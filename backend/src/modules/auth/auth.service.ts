import type { PrismaClient } from "../../generated/prisma/client.js";
import type { GoogleProfileClaims } from "./providers/google.js";
import { hashToken, randomSecret } from "./crypto.js";
import { signAccessToken } from "./tokens.js";
import { randomUUID } from "node:crypto";

export type AuthEnvironment = {
  JWT_ACCESS_SECRET?: string;
  JWT_ACCESS_TTL_SECONDS: number;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  REFRESH_TOKEN_TTL_DAYS: number;
  REFRESH_TOKEN_ROTATION_ENABLED: "true" | "false";
};

export class AuthService {
  constructor(private prisma: PrismaClient, private env: AuthEnvironment) {}

  async synchronizeGoogle(claims: GoogleProfileClaims) {
    if (!claims.sub) throw new Error("Google subject identifier is missing");

    // Both unique identities are resolved with database upserts inside one
    // transaction. Concurrent first logins therefore converge on one user
    // and one Google identity instead of leaking a P2002 to the OAuth callback.
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const user = await tx.user.upsert({
        where: { authSubject: claims.sub },
        create: {
          id: randomUUID(),
          authSubject: claims.sub,
          ...(claims.email ? { email: claims.email } : {}),
          ...(claims.name ? { name: claims.name } : {}),
          ...(claims.avatarUrl ? { avatarUrl: claims.avatarUrl } : {}),
          lastLoginAt: now
        },
        update: {
          ...(claims.email ? { email: claims.email } : {}),
          ...(claims.name ? { name: claims.name } : {}),
          ...(claims.avatarUrl ? { avatarUrl: claims.avatarUrl } : {}),
          lastLoginAt: now
        }
      });

      const identity = await tx.identity.upsert({
        where: {
          provider_providerSubject: {
            provider: "GOOGLE",
            providerSubject: claims.sub
          }
        },
        create: {
          id: randomUUID(),
          userId: user.id,
          provider: "GOOGLE",
          providerSubject: claims.sub,
          ...(claims.email ? { email: claims.email } : {}),
          emailVerified: claims.emailVerified ?? false,
          profileRaw: (claims.profileRaw as object) ?? {},
          updatedAt: now
        },
        update: {
          userId: user.id,
          ...(claims.email ? { email: claims.email } : {}),
          emailVerified: claims.emailVerified ?? false,
          profileRaw: (claims.profileRaw as object) ?? {},
          updatedAt: now
        },
        include: { user: true }
      });

      return identity.user;
    });
  }

  async createSession(user: { id: string; role: "CANDIDATE" | "ADMIN" | "INSTITUTION" | "EMPLOYER" }, metadata: { ipAddress?: string; userAgent?: string }) {
    const refreshToken = randomSecret();
    const familyId = randomSecret(24);
    const expiresAt = new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    const session = await this.prisma.refreshSession.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: hashToken(refreshToken),
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        expiresAt
      }
    });

    const accessToken = signAccessToken(this.env, { sub: user.id, role: user.role, sid: session.id });
    return { accessToken, refreshToken, session };
  }

  async refreshSession(rawRefreshToken: string, metadata: { ipAddress?: string; userAgent?: string }) {
    const tokenHash = hashToken(rawRefreshToken);
    const current = await this.prisma.refreshSession.findUnique({ where: { tokenHash } });

    if (!current) throw new Error("INVALID_REFRESH_TOKEN");
    if (current.revokedAt || current.expiresAt <= new Date()) {
      await this.prisma.refreshSession.updateMany({
        where: { familyId: current.familyId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      throw new Error("REFRESH_TOKEN_REUSE_DETECTED");
    }

    const user = await this.prisma.user.findUnique({ where: { id: current.userId } });
    if (!user || user.status !== "ACTIVE") throw new Error("ACCOUNT_UNAVAILABLE");

    const newRaw = randomSecret();
    const expiresAt = new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    if (this.env.REFRESH_TOKEN_ROTATION_ENABLED === "false") {
      // Explicit opt-out: retain the existing opaque refresh token and extend
      // its session only if it is still active at the database write boundary.
      const renewed = await this.prisma.refreshSession.updateMany({
        where: { id: current.id, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { expiresAt, ipAddress: metadata.ipAddress, userAgent: metadata.userAgent }
      });
      if (renewed.count !== 1) throw new Error("REFRESH_TOKEN_REUSE_DETECTED");
      const session = await this.prisma.refreshSession.findUnique({ where: { id: current.id } });
      if (!session) throw new Error("INVALID_REFRESH_TOKEN");
      const accessToken = signAccessToken(this.env, { sub: user.id, role: user.role, sid: session.id });
      return { accessToken, refreshToken: rawRefreshToken, session };
    }

    let rotated;
    try {
      rotated = await this.prisma.$transaction(async (tx) => {
        // Conditional, so two concurrent refreshes of one token cannot both rotate it.
        const revoked = await tx.refreshSession.updateMany({
          where: { id: current.id, revokedAt: null },
          data: { revokedAt: new Date() }
        });
        if (revoked.count !== 1) throw new Error("REFRESH_TOKEN_REUSE_DETECTED");
        const replacement = await tx.refreshSession.create({
          data: {
            userId: user.id,
            familyId: current.familyId,
            tokenHash: hashToken(newRaw),
            ipAddress: metadata.ipAddress,
            userAgent: metadata.userAgent,
            expiresAt
          }
        });
        await tx.refreshSession.update({
          where: { id: current.id },
          data: { replacedById: replacement.id }
        });
        return replacement;
      }, { maxWait: 20_000, timeout: 20_000 });
    } catch (error) {
      // A concurrent replay can lose the conditional update after the winner commits.
      // Revoke the replacement family outside the failed transaction (which has rolled back).
      if (error instanceof Error && error.message === "REFRESH_TOKEN_REUSE_DETECTED") {
        await this.prisma.refreshSession.updateMany({
          where: { familyId: current.familyId, revokedAt: null },
          data: { revokedAt: new Date() }
        });
      }
      throw error;
    }

    const accessToken = signAccessToken(this.env, { sub: user.id, role: user.role, sid: rotated.id });
    return { accessToken, refreshToken: newRaw, session: rotated };
  }

  async revokeSession(rawRefreshToken: string, reason = "USER_LOGOUT") {
    const session = await this.prisma.refreshSession.findUnique({
      where: { tokenHash: hashToken(rawRefreshToken) }
    });
    if (!session) return;
    await this.prisma.refreshSession.updateMany({
      where: { familyId: session.familyId },
      data: { revokedAt: new Date() }
    });
  }

  async listSessions(userId: string) {
    return this.prisma.refreshSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: { id: true, familyId: true, ipAddress: true, userAgent: true, createdAt: true, expiresAt: true }
    });
  }

  async revokeSessionById(userId: string, sessionId: string) {
    const session = await this.prisma.refreshSession.findFirst({ where: { id: sessionId, userId } });
    if (!session) return false;
    await this.prisma.refreshSession.updateMany({
      where: { familyId: session.familyId },
      data: { revokedAt: new Date() }
    });
    return true;
  }

  async revokeAllSessions(userId: string) {
    await this.prisma.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() }
    });
  }

  async revokeAccessToken(userId: string, tokenHash: string, expiresAt: Date, reason = "USER_LOGOUT") {
    await this.prisma.revokedToken.upsert({
      where: { tokenHash },
      create: { userId, tokenHash, expiresAt, reason },
      update: { expiresAt, reason }
    });
  }
}

import { describe, expect, it, vi } from "vitest";
import { AuthService } from "../src/modules/auth/auth.service.js";

describe("Google identity synchronization", () => {
  it("resolves first-login user and identity through unique-key upserts in one transaction", async () => {
    const user = { id: "user-1", authSubject: "google-subject", role: "CANDIDATE" };
    const identity = { id: "identity-1", userId: user.id, user };
    const userUpsert = vi.fn().mockResolvedValue(user);
    const identityUpsert = vi.fn().mockResolvedValue(identity);
    const transaction = vi.fn(async (work: (tx: any) => Promise<unknown>) =>
      work({ user: { upsert: userUpsert }, identity: { upsert: identityUpsert } })
    );
    const prisma = { $transaction: transaction };
    const env = {
      JWT_ACCESS_SECRET: "test-secret",
      JWT_ACCESS_TTL_SECONDS: 900,
      JWT_ISSUER: "interviewbit",
      JWT_AUDIENCE: "interviewbit-api",
      REFRESH_TOKEN_TTL_DAYS: 30,
      REFRESH_TOKEN_ROTATION_ENABLED: "true" as const
    };
    const service = new AuthService(prisma as never, env);

    const result = await service.synchronizeGoogle({
      sub: "google-subject",
      email: "candidate@example.com",
      emailVerified: true,
      name: "Candidate",
      avatarUrl: "https://example.com/avatar.png",
      profileRaw: { sub: "google-subject" }
    });

    expect(result).toEqual(user);
    expect(transaction).toHaveBeenCalledOnce();
    expect(userUpsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { authSubject: "google-subject" },
      create: expect.objectContaining({ authSubject: "google-subject" }),
      update: expect.objectContaining({ lastLoginAt: expect.any(Date) })
    }));
    expect(identityUpsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        provider_providerSubject: {
          provider: "GOOGLE",
          providerSubject: "google-subject"
        }
      },
      create: expect.objectContaining({ userId: user.id, provider: "GOOGLE" }),
      update: expect.objectContaining({ userId: user.id }),
      include: { user: true }
    }));
  });

  it("rejects a Google profile without a stable subject", async () => {
    const service = new AuthService({} as never, {
      JWT_ACCESS_TTL_SECONDS: 900,
      JWT_ISSUER: "interviewbit",
      JWT_AUDIENCE: "interviewbit-api",
      REFRESH_TOKEN_TTL_DAYS: 30,
      REFRESH_TOKEN_ROTATION_ENABLED: "true"
    });

    await expect(service.synchronizeGoogle({ sub: "" } as never))
      .rejects.toThrow("Google subject identifier is missing");
  });
});

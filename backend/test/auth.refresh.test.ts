import { describe, expect, it, vi } from "vitest";
import { AuthService } from "../src/modules/auth/auth.service.js";

describe("refresh-token reuse handling", () => {
  it("revokes the surviving family when a concurrent refresh loses the rotation race", async () => {
    const current = {
      id: "session-current",
      userId: "user-1",
      familyId: "family-1",
      tokenHash: "stored-hash",
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000)
    };
    const familyRevoke = vi.fn().mockResolvedValue({ count: 1 });
    const txConditionalRevoke = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      refreshSession: {
        findUnique: vi.fn().mockResolvedValue(current),
        updateMany: familyRevoke
      },
      user: { findUnique: vi.fn().mockResolvedValue({ id: "user-1", role: "CANDIDATE", status: "ACTIVE" }) },
      $transaction: vi.fn(async (work: (tx: any) => Promise<unknown>) => work({
        refreshSession: { updateMany: txConditionalRevoke }
      }))
    };
    const env = {
      JWT_ACCESS_SECRET: "test-secret",
      JWT_ACCESS_TTL_SECONDS: 900,
      JWT_ISSUER: "interviewbit",
      JWT_AUDIENCE: "interviewbit-api",
      REFRESH_TOKEN_TTL_DAYS: 30,
      REFRESH_TOKEN_ROTATION_ENABLED: "true" as const
    };
    const service = new AuthService(prisma as never, env);

    await expect(service.refreshSession("replayed-token", {})).rejects.toThrow("REFRESH_TOKEN_REUSE_DETECTED");
    expect(txConditionalRevoke).toHaveBeenCalledOnce();
    expect(familyRevoke).toHaveBeenCalledWith({
      where: { familyId: "family-1", revokedAt: null },
      data: { revokedAt: expect.any(Date) }
    });
  });
  it("keeps the same refresh token when rotation is explicitly disabled", async () => {
    const current = {
      id: "session-current",
      userId: "user-1",
      familyId: "family-1",
      tokenHash: "stored-hash",
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000)
    };
    const renewed = { ...current, expiresAt: new Date(Date.now() + 30 * 86_400_000) };
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findUnique = vi.fn().mockResolvedValueOnce(current).mockResolvedValueOnce(renewed);
    const transaction = vi.fn();
    const prisma = {
      refreshSession: { findUnique, updateMany },
      user: { findUnique: vi.fn().mockResolvedValue({ id: "user-1", role: "CANDIDATE", status: "ACTIVE" }) },
      $transaction: transaction
    };
    const env = {
      JWT_ACCESS_SECRET: "test-secret",
      JWT_ACCESS_TTL_SECONDS: 900,
      JWT_ISSUER: "interviewbit",
      JWT_AUDIENCE: "interviewbit-api",
      REFRESH_TOKEN_TTL_DAYS: 30,
      REFRESH_TOKEN_ROTATION_ENABLED: "false" as const
    };
    const service = new AuthService(prisma as never, env);

    const result = await service.refreshSession("same-refresh-token", { userAgent: "test-agent" });

    expect(result.refreshToken).toBe("same-refresh-token");
    expect(result.session.id).toBe(current.id);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: current.id, revokedAt: null, expiresAt: { gt: expect.any(Date) } },
      data: { expiresAt: expect.any(Date), ipAddress: undefined, userAgent: "test-agent" }
    });
    expect(transaction).not.toHaveBeenCalled();
  });

});

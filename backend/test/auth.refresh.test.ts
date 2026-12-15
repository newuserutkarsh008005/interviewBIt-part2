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
});

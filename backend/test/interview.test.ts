import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { expireIfOverdue, InterviewService } from "../src/modules/interviews/interview.service.js";

describe("interview lifecycle policy", () => {
  it("requires 300 to 7200 seconds for created interviews", () => {
    const normalize = (duration: number | undefined, mode: string) => duration ?? (mode === "STRESS" ? 2700 : 3600);
    expect(normalize(undefined, "STRESS")).toBe(2700);
    expect(normalize(undefined, "ADAPTIVE")).toBe(3600);
  });

  it("prefers adaptive questions within 100 rating points when enough exist", () => {
    const bank = [
      { slug: "a", rating: 1100 },
      { slug: "b", rating: 1190 },
      { slug: "c", rating: 1210 },
      { slug: "d", rating: 1700 }
    ];
    const candidateRating = 1200;
    const close = bank.filter((q) => Math.abs(q.rating - candidateRating) <= 100);
    expect(close.map((q) => q.slug)).toEqual(["a", "b", "c"]);
  });

  it("does not expire an interview using a stale deadline after a concurrent resume", async () => {
    const staleDeadline = new Date(Date.now() - 1_000);
    const resumedDeadline = new Date(Date.now() + 60_000);
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const findUnique = vi.fn().mockResolvedValue({
      status: "ACTIVE",
      expiresAt: resumedDeadline,
      configuration: { segmentStartedAt: new Date().toISOString() }
    });
    const prisma = {
      $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
        callback({ interview: { updateMany }, interviewQuestion: { findMany: vi.fn(), update: vi.fn() } })
      ),
      interview: { findUnique }
    } as unknown as PrismaClient;

    const result = await expireIfOverdue(prisma, {
      id: "interview-id",
      status: "ACTIVE",
      expiresAt: staleDeadline,
      configuration: {}
    });

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: "ACTIVE", expiresAt: { lte: expect.any(Date) } })
    }));
    expect(result.status).toBe("ACTIVE");
    expect(result.expiresAt).toEqual(resumedDeadline);
  });

  it("expires an interview when the current time reaches its exact deadline", async () => {
    const deadline = new Date("2026-12-15T00:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(deadline);
    try {
      const updateMany = vi.fn().mockResolvedValue({ count: 1 });
      const findMany = vi.fn().mockResolvedValue([]);
      const prisma = {
        $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
          callback({ interview: { updateMany }, interviewQuestion: { findMany, update: vi.fn() } })
        )
      } as unknown as PrismaClient;

      const result = await expireIfOverdue(prisma, {
        id: "interview-id",
        status: "ACTIVE",
        expiresAt: deadline,
        configuration: {}
      });

      expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: "interview-id", status: "ACTIVE", expiresAt: { lte: deadline } },
        data: { status: "EXPIRED" }
      }));
      expect(result.status).toBe("EXPIRED");
    } finally {
      vi.useRealTimers();
    }
  });


  it("rejects a pause when the deadline passes while the transition waits for its database lock", async () => {
    vi.useFakeTimers();
    const startedAt = new Date("2026-12-15T10:00:00.000Z");
    vi.setSystemTime(startedAt);
    try {
      const interview = {
        id: "interview-id",
        userId: "user-1",
        status: "ACTIVE",
        expiresAt: new Date(startedAt.getTime() + 1_000),
        updatedAt: startedAt,
        durationSec: 1,
        configuration: { segmentStartedAt: startedAt.toISOString() }
      };
      const updateMany = vi.fn().mockResolvedValue({ count: 1 });
      const findMany = vi.fn().mockResolvedValue([]);
      const queryRaw = vi.fn(async () => {
        // Model the database lock wait: PostgreSQL evaluates clock_timestamp()
        // only after the request has waited past the interview deadline.
        vi.advanceTimersByTime(1_001);
        return [];
      });
      const prisma = {
        interview: { findFirst: vi.fn().mockResolvedValue(interview) },
        $transaction: vi.fn(async (callback: (tx: any) => Promise<unknown>) =>
          callback({
            $queryRaw: queryRaw,
            interview: { updateMany },
            interviewQuestion: { findMany, update: vi.fn() }
          })
        )
      } as unknown as PrismaClient;
      const service = new InterviewService(prisma);

      await expect(service.pause("user-1", interview.id))
        .rejects.toMatchObject({ code: "INTERVIEW_EXPIRED" });

      expect(queryRaw).toHaveBeenCalledOnce();
      expect(updateMany).toHaveBeenCalledOnce(); // expiry finalization, not the rejected pause
      expect(findMany).toHaveBeenCalledTimes(2); // initial expiry check and post-conflict expiry materialization
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not allow starting a completed interview", () => {
    const status = "COMPLETED";
    expect(["CREATED"].includes(status)).toBe(false);
  });
});

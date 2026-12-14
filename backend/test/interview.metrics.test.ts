import { describe, expect, it } from "vitest";
import {
  buildInterviewReportSummary,
  calculateElapsedSeconds,
  calculatePauseExtension
} from "../src/modules/interviews/interview.metrics.js";

describe("interview lifecycle metrics", () => {
  it("extends the deadline by the exact paused duration", () => {
    const pausedAt = new Date("2026-12-14T10:00:00.000Z");
    const now = new Date("2026-12-14T10:05:30.000Z");
    const expiresAt = new Date("2026-12-14T10:45:00.000Z");
    const result = calculatePauseExtension(expiresAt, pausedAt, now);
    expect(result.pauseMs).toBe(330_000);
    expect(result.expiresAt?.toISOString()).toBe("2026-12-14T10:50:30.000Z");
  });

  it("excludes paused time from elapsed interview duration", () => {
    expect(calculateElapsedSeconds(
      new Date("2026-12-14T10:00:00.000Z"),
      new Date("2026-12-14T10:30:00.000Z"),
      5 * 60 * 1000
    )).toBe(1500);
  });

  it("builds a safe aggregate report with topic and rating summaries", () => {
    const summary = buildInterviewReportSummary({
      interviewId: "interview-1",
      mode: "ADAPTIVE",
      durationSec: 1800,
      startedAt: new Date("2026-12-14T10:00:00.000Z"),
      completedAt: new Date("2026-12-14T10:30:00.000Z"),
      totalPausedMs: 5 * 60 * 1000,
      questions: [
        { status: "SOLVED", attempts: 2, timeSpentSec: 600, finalVerdict: "ACCEPTED", question: { topic: { name: "Arrays" } } },
        { status: "FAILED", attempts: 1, timeSpentSec: 500, finalVerdict: "WRONG_ANSWER", question: { topic: { name: "Arrays" } } },
        { status: "SKIPPED", attempts: 0, timeSpentSec: 0, finalVerdict: null, question: { topic: { name: "Trees" } } }
      ],
      ratings: [{ delta: 12, ratingBefore: 1200, ratingAfter: 1212 }]
    });

    expect(summary.elapsedSec).toBe(1500);
    expect(summary.questions).toEqual({ total: 3, solved: 1, failed: 1, skipped: 1, attempted: 2, totalAttempts: 3 });
    expect(summary.accuracyPercent).toBe(50);
    expect(summary.topicBreakdown).toEqual([
      { topic: "Arrays", total: 2, solved: 1, attempts: 3, timeSpentSec: 1100 },
      { topic: "Trees", total: 1, solved: 0, attempts: 0, timeSpentSec: 0 }
    ]);
    expect(summary.rating).toEqual({ delta: 12, updates: 1, latest: 1212 });
    expect(JSON.stringify(summary)).not.toContain("sourceCode");
  });
});

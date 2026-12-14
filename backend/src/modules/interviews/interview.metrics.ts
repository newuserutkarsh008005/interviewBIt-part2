export type InterviewReportQuestion = {
  status: string;
  attempts: number;
  timeSpentSec: number;
  finalVerdict: string | null;
  question: { topic?: { name?: string | null } | null };
};

export type InterviewReportRating = {
  delta: number;
  ratingBefore: number;
  ratingAfter: number;
};

export function calculatePauseExtension(expiresAt: Date | null, pausedAt: Date | null, now: Date) {
  const pauseMs = pausedAt ? Math.max(0, now.getTime() - pausedAt.getTime()) : 0;
  return {
    pauseMs,
    expiresAt: expiresAt ? new Date(expiresAt.getTime() + pauseMs) : null
  };
}

export function calculateElapsedSeconds(startedAt: Date | null, completedAt: Date, totalPausedMs: number) {
  if (!startedAt) return 0;
  return Math.max(0, Math.round((completedAt.getTime() - startedAt.getTime() - totalPausedMs) / 1000));
}

export function buildInterviewReportSummary(input: {
  interviewId: string;
  mode: string;
  durationSec: number | null;
  startedAt: Date | null;
  completedAt: Date;
  totalPausedMs: number;
  questions: InterviewReportQuestion[];
  ratings: InterviewReportRating[];
}) {
  const solved = input.questions.filter((item) => item.status === "SOLVED").length;
  const failed = input.questions.filter((item) => item.status === "FAILED").length;
  const skipped = input.questions.filter((item) => item.status === "SKIPPED").length;
  const attempted = input.questions.filter((item) => item.attempts > 0).length;
  const totalAttempts = input.questions.reduce((sum, item) => sum + item.attempts, 0);
  const totalTimeSec = input.questions.reduce((sum, item) => sum + item.timeSpentSec, 0);
  const verdictCounts: Record<string, number> = {};
  const topicMap = new Map<string, { topic: string; total: number; solved: number; attempts: number; timeSpentSec: number }>();

  for (const item of input.questions) {
    const verdict = item.finalVerdict ?? (item.status === "SKIPPED" ? "SKIPPED" : item.status);
    verdictCounts[verdict] = (verdictCounts[verdict] ?? 0) + 1;
    const topicName = item.question.topic?.name ?? "Uncategorized";
    const current = topicMap.get(topicName) ?? { topic: topicName, total: 0, solved: 0, attempts: 0, timeSpentSec: 0 };
    current.total += 1;
    current.solved += item.status === "SOLVED" ? 1 : 0;
    current.attempts += item.attempts;
    current.timeSpentSec += item.timeSpentSec;
    topicMap.set(topicName, current);
  }

  const ratingDelta = input.ratings.reduce((sum, row) => sum + row.delta, 0);
  return {
    version: "interview-report-v1",
    interviewId: input.interviewId,
    mode: input.mode,
    status: "COMPLETED",
    startedAt: input.startedAt?.toISOString() ?? null,
    completedAt: input.completedAt.toISOString(),
    durationSec: input.durationSec,
    elapsedSec: calculateElapsedSeconds(input.startedAt, input.completedAt, input.totalPausedMs),
    questions: { total: input.questions.length, solved, failed, skipped, attempted, totalAttempts },
    accuracyPercent: attempted ? Math.round((solved / attempted) * 10000) / 100 : 0,
    totalTimeSec,
    averageTimePerQuestionSec: input.questions.length ? Math.round(totalTimeSec / input.questions.length) : 0,
    verdictCounts,
    topicBreakdown: [...topicMap.values()],
    rating: {
      delta: ratingDelta,
      updates: input.ratings.length,
      latest: input.ratings.length ? input.ratings[input.ratings.length - 1].ratingAfter : null
    }
  };
}

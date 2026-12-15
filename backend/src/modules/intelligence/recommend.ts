import type { PrismaClient } from "../../generated/prisma/client.js";
import { activeQuestions, filterQuestions, taxonomyOf, type QuestionFilter } from "../questions/bank.js";
import { breakdown, loadAttempts, solveSummary } from "../analytics/activity.js";
import { explainChoice, rankQuestions, SELECTION_POLICY, type SelectionContext } from "./selection.js";

/** Below this share of attempted questions solved, a topic or pattern counts as weak. */
export const WEAK_BELOW = 0.6;

/** What is known about a user for choosing questions: rating, what they have seen and where they struggle. */
export async function learnerContext(prisma: PrismaClient, userId: string) {
  const [user, attempts, assigned, records] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { rating: true } }),
    loadAttempts(prisma, userId),
    prisma.interviewQuestion.findMany({ where: { interview: { userId }, startedAt: { not: null } }, select: { question: { select: { slug: true } } } }),
    activeQuestions()
  ]);
  const summary = solveSummary(attempts);
  const weak = (keyOf: (record: any) => string) => breakdown(attempts, records, keyOf).filter((group) => group.solveRate < WEAK_BELOW);
  const weakTopics = weak((record) => taxonomyOf(record).topic.slug);
  const weakPatterns = weak((record) => taxonomyOf(record).pattern.slug);
  const context: SelectionContext = {
    targetRating: user?.rating ?? 1200,
    seen: new Set([...summary.attempted, ...assigned.map((item) => item.question.slug)]),
    weak: new Set([...weakTopics, ...weakPatterns].map((group) => group.name))
  };
  return { context, records, attempts, summary, weakTopics, weakPatterns };
}

export async function recommend(prisma: PrismaClient, userId: string, filter: QuestionFilter = {}, limit = 5) {
  const learner = await learnerContext(prisma, userId);
  const unsolved = filterQuestions(learner.records, filter).filter((record) => !learner.summary.solved.has(record.slug));
  return {
    policy: SELECTION_POLICY,
    targetRating: learner.context.targetRating,
    questions: rankQuestions(unsolved, learner.context).slice(0, limit).map((record) => ({
      slug: record.slug, title: record.title, difficulty: record.difficulty, rating: record.rating,
      topic: taxonomyOf(record).topic, reason: explainChoice(record, learner.context)
    }))
  };
}

import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";

export type EvaluationInput = {
  userId: string;
  interviewQuestionId: string;
  questionRating: number;
  questionTopicId: string;
  questionSubtopicId: string;
  questionPatternId: string;
  verdict: "ACCEPTED" | "WRONG_ANSWER" | "COMPILATION_ERROR" | "RUNTIME_ERROR" | "TIME_LIMIT_EXCEEDED" | "MEMORY_LIMIT_EXCEEDED" | "INTERNAL_ERROR";
  passedTests: number;
  totalTests: number;
  attempts: number;
  runtimeMs: number | null;
};

export class RatingAndMasteryService {
  constructor(private prisma: PrismaClient) {}

  async evaluate(input: EvaluationInput, transaction?: any) {
    const apply = async (tx: any) => {
      const existingHistory = await tx.userRatingHistory.findUnique({
        where: { interviewQuestionId: input.interviewQuestionId }
      });
      if (existingHistory) return { ratingUpdated: false, history: existingHistory };

      const user = await tx.user.findUnique({ where: { id: input.userId } });
      if (!user) throw new Error("User not found");

      const correctness = input.verdict === "ACCEPTED" ? 1 : input.passedTests > 0 && input.totalTests > 0
        ? input.passedTests / input.totalTests
        : 0;
      const difficultyGap = Math.max(-300, Math.min(300, input.questionRating - user.rating));
      const difficultyCredit = difficultyGap / 300;
      const attemptPenalty = Math.max(0, input.attempts - 1) * 0.04;
      const speedCredit = input.runtimeMs != null ? Math.max(0, Math.min(0.15, 0.15 - input.runtimeMs / 100000)) : 0;

      const performance = 0.40 * correctness + 0.20 * (0.5 + difficultyCredit * 0.5)
        + 0.15 * (correctness * 0.8) + 0.10 * speedCredit + 0.05 * Math.max(0, 1 - attemptPenalty);
      const boundedDelta = Math.max(-30, Math.min(30, Math.round(performance * 40 - 20)));
      const ratingAfter = Math.max(400, Math.min(3000, user.rating + boundedDelta));

      await tx.user.update({ where: { id: user.id }, data: { rating: ratingAfter } });

      const history = await tx.userRatingHistory.create({
        data: {
          id: randomUUID(), userId: user.id, interviewQuestionId: input.interviewQuestionId,
          ratingBefore: user.rating, ratingAfter, delta: ratingAfter - user.rating,
          policyVersion: "rating-v1.0",
          reasons: {
            correctness: correctness,
            difficultyGap,
            difficultyCredit,
            attemptPenalty,
            speedCredit,
            weights: { correctness: 0.40, difficulty: 0.20, optimization: 0.15, speed: 0.10, attempts: 0.05 }
          }
        }
      });

      const solved = input.verdict === "ACCEPTED";
      await this.updateMastery(tx, "topic", input.userId, input.questionTopicId, solved, input.attempts, input.runtimeMs);
      await this.updateMastery(tx, "subtopic", input.userId, input.questionSubtopicId, solved, input.attempts, input.runtimeMs);
      await this.updateMastery(tx, "pattern", input.userId, input.questionPatternId, solved, input.attempts, input.runtimeMs);

      return { ratingUpdated: true, history };
    };
    const operation = transaction
      ? apply(transaction)
      : this.prisma.$transaction(apply, { maxWait: 20_000, timeout: 20_000 });
    return operation.catch((error: { code?: string }) => {
      // Another submission for this question recorded the rating first; this transaction rolled back.
      if (error.code === "P2002") return { ratingUpdated: false, history: null };
      throw error;
    });
  }

  async handleSubmissionCompleted(submission: any, transaction?: any) {
    if (!submission.interviewQuestionId) return { ratingUpdated: false };
    const client = transaction ?? this.prisma;
    const interviewQuestion = await client.interviewQuestion.findUnique({
      where: { id: submission.interviewQuestionId },
      include: { question: true }
    });
    if (!interviewQuestion) return { ratingUpdated: false };

    const verdict = String(submission.verdict || "INTERNAL_ERROR") as EvaluationInput["verdict"];
    if (submission.kind === "RUN" || verdict === "INTERNAL_ERROR") return { ratingUpdated: false };
    return this.evaluate({
      userId: submission.userId,
      interviewQuestionId: interviewQuestion.id,
      questionRating: interviewQuestion.question.rating,
      questionTopicId: interviewQuestion.question.topicId,
      questionSubtopicId: interviewQuestion.question.subtopicId,
      questionPatternId: interviewQuestion.question.patternId,
      verdict,
      passedTests: submission.passedTests ?? 0,
      totalTests: submission.totalTests ?? 0,
      attempts: interviewQuestion.attempts,
      runtimeMs: submission.executionTime ?? submission.runtimeMs ?? null
    }, transaction);
  }

  private async updateMastery(tx: any, kind: "topic" | "subtopic" | "pattern", userId: string, entityId: string, solved: boolean, attempts: number, runtimeMs: number | null) {
    if (kind === "topic") {
      const current = await tx.userTopicMastery.findUnique({ where: { userId_topicId: { userId, topicId: entityId } } });
      const previousAttempts = current?.attempts ?? 0;
      const previousSolved = current?.solved ?? 0;
      const newAttempts = previousAttempts + 1;
      const newSolved = previousSolved + (solved ? 1 : 0);
      const successRate = newSolved / newAttempts;
      const score = Math.max(0, Math.min(100, successRate * 100 - Math.max(0, attempts - 1) * 2));
      await tx.userTopicMastery.upsert({
        where: { userId_topicId: { userId, topicId: entityId } },
        create: { userId, topicId: entityId, attempts: 1, solved: solved ? 1 : 0, totalSubmissions: 1, totalTimeSeconds: Math.round((runtimeMs ?? 0) / 1000), score },
        update: { attempts: newAttempts, solved: newSolved, totalSubmissions: { increment: 1 }, totalTimeSeconds: { increment: Math.round((runtimeMs ?? 0) / 1000) }, score }
      });
    } else if (kind === "subtopic") {
      const current = await tx.userSubtopicMastery.findUnique({ where: { userId_subtopicId: { userId, subtopicId: entityId } } });
      const previousAttempts = current?.attempts ?? 0;
      const previousSolved = current?.solved ?? 0;
      const newAttempts = previousAttempts + 1;
      const newSolved = previousSolved + (solved ? 1 : 0);
      const score = Math.max(0, Math.min(100, (newSolved / newAttempts) * 100 - Math.max(0, attempts - 1) * 2));
      await tx.userSubtopicMastery.upsert({
        where: { userId_subtopicId: { userId, subtopicId: entityId } },
        create: { userId, subtopicId: entityId, attempts: 1, solved: solved ? 1 : 0, totalSubmissions: 1, totalTimeSeconds: Math.round((runtimeMs ?? 0) / 1000), score },
        update: { attempts: newAttempts, solved: newSolved, totalSubmissions: { increment: 1 }, totalTimeSeconds: { increment: Math.round((runtimeMs ?? 0) / 1000) }, score }
      });
    } else {
      const current = await tx.userPatternMastery.findUnique({ where: { userId_patternId: { userId, patternId: entityId } } });
      const previousAttempts = current?.attempts ?? 0;
      const previousSolved = current?.solved ?? 0;
      const newAttempts = previousAttempts + 1;
      const newSolved = previousSolved + (solved ? 1 : 0);
      const score = Math.max(0, Math.min(100, (newSolved / newAttempts) * 100 - Math.max(0, attempts - 1) * 2));
      await tx.userPatternMastery.upsert({
        where: { userId_patternId: { userId, patternId: entityId } },
        create: { userId, patternId: entityId, attempts: 1, solved: solved ? 1 : 0, totalSubmissions: 1, totalTimeSeconds: Math.round((runtimeMs ?? 0) / 1000), score },
        update: { attempts: newAttempts, solved: newSolved, totalSubmissions: { increment: 1 }, totalTimeSeconds: { increment: Math.round((runtimeMs ?? 0) / 1000) }, score }
      });
    }
  }
}

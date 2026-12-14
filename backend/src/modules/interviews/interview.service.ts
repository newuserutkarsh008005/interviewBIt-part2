import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { buildInterviewReportSummary, calculatePauseExtension } from "./interview.metrics.js";

export type InterviewMode = "ADAPTIVE" | "COMPANY" | "STRESS";

function taxonomyEntry(value: unknown, fallback: unknown): { slug: string; name: string } {
  const entry = typeof value === "object" && value !== null ? value as { slug?: unknown; name?: unknown } : null;
  const rawSlug = typeof value === "string" ? value : entry?.slug ?? fallback;
  const slug = String(rawSlug ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!slug) throw new Error("Question is missing taxonomy metadata");
  const rawName = typeof value === "string" ? value : entry?.name;
  const name = String(rawName ?? slug.replace(/-/g, " "))
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
  return { slug, name };
}

async function readQuestionBank() {
  const directory = path.resolve(process.cwd(), "../question");
  const files = (await fs.readdir(directory)).filter((name) => name.endsWith(".json"));
  const records: any[] = [];
  for (const file of files) records.push(...JSON.parse(await fs.readFile(path.join(directory, file), "utf8")));
  return records.filter((record) => record.status === "active");
}

function toCandidateQuestion(question: any) {
  if (!question) return null;
  return {
    id: question.id,
    slug: question.slug,
    title: question.title,
    statement: question.statement,
    constraints: question.constraints,
    difficulty: question.difficulty,
    rating: question.rating,
    rarity: question.rarity,
    topicId: question.topicId,
    subtopicId: question.subtopicId,
    patternId: question.patternId,
    functionName: question.functionName,
    signature: question.signature,
    starterCode: question.starterCode,
    expectedTimeComplexity: question.expectedTimeComplexity,
    expectedSpaceComplexity: question.expectedSpaceComplexity,
    concepts: question.concepts,
    prerequisites: question.prerequisites,
    commonMistakes: question.commonMistakes,
    edgeCaseConcepts: question.edgeCaseConcepts,
    sourceUrl: question.sourceUrl,
    subPattern: question.subPattern,
    resources: question.resources
  };
}

function toCandidateSubmission(submission: any) {
  return {
    id: submission.id,
    kind: submission.kind,
    language: submission.language,
    sourceCode: submission.sourceCode,
    status: submission.status,
    verdict: submission.verdict,
    passedTests: submission.passedTests,
    totalTests: submission.totalTests,
    runtimeMs: submission.runtimeMs,
    memoryKb: submission.memoryKb,
    createdAt: submission.createdAt,
    evaluatedAt: submission.evaluatedAt
  };
}

export class InterviewService {
  constructor(private prisma: PrismaClient) {}

  private async ensureQuestion(record: any) {
    const existing = await this.prisma.question.findUnique({ where: { slug: record.slug } });
    if (existing) return existing;

    const topicEntry = taxonomyEntry(record.topic, record.topicSlug);
    const subtopicEntry = taxonomyEntry(record.subtopic, record.subtopicSlug);
    const patternEntry = taxonomyEntry(record.pattern, record.patternSlug);
    const topic = await this.prisma.topic.upsert({
      where: { slug: topicEntry.slug },
      update: { name: topicEntry.name },
      create: { id: randomUUID(), slug: topicEntry.slug, name: topicEntry.name }
    });
    const subtopicExisting = await this.prisma.subtopic.findUnique({ where: { slug: subtopicEntry.slug } });
    const subtopic = subtopicExisting
      ? await this.prisma.subtopic.update({ where: { id: subtopicExisting.id }, data: { name: subtopicEntry.name, topicId: topic.id } })
      : await this.prisma.subtopic.create({ data: { id: randomUUID(), topicId: topic.id, slug: subtopicEntry.slug, name: subtopicEntry.name } });
    const patternExisting = await this.prisma.pattern.findUnique({ where: { slug: patternEntry.slug } });
    const pattern = patternExisting
      ? await this.prisma.pattern.update({ where: { id: patternExisting.id }, data: { name: patternEntry.name, topicId: topic.id } })
      : await this.prisma.pattern.create({ data: { id: randomUUID(), topicId: topic.id, slug: patternEntry.slug, name: patternEntry.name } });

    const difficulty = String(record.difficulty || "MEDIUM").toUpperCase();
    const rarityValue = typeof record.rarity === "string" ? record.rarity.toUpperCase() : "COMMON";
    const rarity = rarityValue === "RARE" || rarityValue === "UNCOMMON" ? rarityValue : "COMMON";
    return this.prisma.question.create({
      data: {
        id: randomUUID(), slug: record.slug, title: record.title, statement: record.statement,
        constraints: JSON.stringify(record.constraints ?? []), difficulty: difficulty as any,
        rating: record.rating ?? 1200, rarity: rarity as any, adaptiveWeight: record.adaptiveWeight ?? 1,
        status: "PUBLISHED", topicId: topic.id, subtopicId: subtopic.id, patternId: pattern.id,
        sourceUrl: record.sourceUrl, functionName: record.functionName ?? "solution",
        signature: record.signature ?? {}, starterCode: record.starterCode ?? {}, referenceSolution: record.referenceSolution ?? null,
        expectedTimeComplexity: record.expectedTimeComplexity ?? "O(n)", expectedSpaceComplexity: record.expectedSpaceComplexity ?? "O(1)",
        acceptableApproaches: (record.acceptableApproaches ?? []).map((item: any) => String(item.name ?? item)),
        concepts: record.concepts ?? [], prerequisites: record.prerequisites ?? [], commonMistakes: record.commonMistakes ?? [],
        edgeCaseConcepts: record.edgeCaseConcepts ?? [], interviewerIntent: record.interviewerIntent ?? "",
        skillsEvaluated: record.skillsEvaluated ?? [], failureModes: record.failureModes ?? [], difficultyDimensions: record.difficultyDimensions ?? {},
        subPattern: record.subPattern ?? null, resources: record.resources ?? null
      }
    });
  }

  async create(userId: string, mode: InterviewMode, durationSec: number, companySlug?: string) {
    const open = await this.prisma.interview.findFirst({
      where: { userId, status: { in: ["CREATED", "ACTIVE", "PAUSED"] as any } }
    });
    if (open) return { interview: open, conflict: true };

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const bank = await readQuestionBank();
    let eligible = bank;

    if (mode === "ADAPTIVE") {
      const candidateRating = user?.rating ?? 1200;
      const close = bank.filter((record) => Math.abs((record.rating ?? 1200) - candidateRating) <= 100);
      if (close.length >= 3) eligible = close;
    }

    if (mode === "STRESS") {
      eligible = [...bank].sort((a, b) => (a.rating ?? 1200) - (b.rating ?? 1200));
    }

    if (mode === "COMPANY") {
      eligible = eligible.filter((record) => !companySlug || record.companies?.includes(companySlug));
      if (!eligible.length) eligible = bank;
    }

    const selected = eligible.slice(0, Math.max(1, Math.min(3, eligible.length)));
    const questions: Array<{ id: string }> = [];
    for (const record of selected) questions.push(await this.ensureQuestion(record));

    return this.prisma.$transaction(async (tx) => {
      const interview = await tx.interview.create({
        data: {
          id: randomUUID(), userId, mode, durationSec,
          status: "CREATED", expiresAt: durationSec ? new Date(Date.now() + durationSec * 1000) : null,
          configuration: { mode, companySlug: companySlug ?? null, durationSec, selectedCount: selected.length }
        }
      });

      for (let index = 0; index < selected.length; index++) {
        const question = questions[index]!;
        await tx.interviewQuestion.create({
          data: {
            id: randomUUID(), interviewId: interview.id, questionId: question.id, position: index + 1,
            status: "PENDING", selectionReason: {
              mode, difficultyFit: selected[index].rating,
              rarity: selected[index].rarity,
              candidateRating: user?.rating ?? 1200,
              companySlug: companySlug ?? null
            }, questionRatingAtSelection: selected[index].rating ?? 1200
          }
        });
      }
      return { interview, conflict: false };
    }, { maxWait: 20_000, timeout: 20_000 });
  }

  async get(userId: string, interviewId: string) {
    await this.expireIfNeeded(userId, interviewId);
    const interview = await this.prisma.interview.findFirst({
      where: { id: interviewId, userId },
      include: { questions: { include: { question: true, submissions: { orderBy: { createdAt: "desc" } } }, orderBy: { position: "asc" } }, reports: true }
    });
    if (!interview) return null;

    return {
      ...interview,
      questions: interview.questions.map((item: any) => ({
        id: item.id,
        interviewId: item.interviewId,
        questionId: item.questionId,
        position: item.position,
        status: item.status,
        selectionReason: item.selectionReason,
        questionRatingAtSelection: item.questionRatingAtSelection,
        startedAt: item.startedAt,
        finishedAt: item.finishedAt,
        submittedAt: item.submittedAt,
        finalVerdict: item.finalVerdict,
        timeSpentSec: item.timeSpentSec,
        attempts: item.attempts,
        question: toCandidateQuestion(item.question),
        submissions: item.submissions.map(toCandidateSubmission)
      }))
    };
  }

  async history(userId: string, page: number, limit: number) {
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.interview.findMany({ where: { userId }, include: { questions: true }, orderBy: { createdAt: "desc" }, skip, take: limit }),
      this.prisma.interview.count({ where: { userId } })
    ]);
    return { items, page, limit, total };
  }

  private async expireIfNeeded(userId: string, interviewId: string, now = new Date()) {
    const expired = await this.prisma.interview.updateMany({
      where: { id: interviewId, userId, status: "ACTIVE", expiresAt: { lte: now } },
      data: { status: "EXPIRED" }
    });
    if (expired.count) {
      await this.prisma.interviewQuestion.updateMany({
        where: { interviewId, status: "PENDING" },
        data: { status: "SKIPPED", finishedAt: now }
      });
      const activeQuestion = await this.prisma.interviewQuestion.findFirst({
        where: { interviewId, status: "IN_PROGRESS" }
      });
      if (activeQuestion) {
        const spent = activeQuestion.startedAt
          ? Math.max(0, Math.round((now.getTime() - activeQuestion.startedAt.getTime()) / 1000))
          : 0;
        await this.prisma.interviewQuestion.update({
          where: { id: activeQuestion.id },
          data: { status: "FAILED", finishedAt: now, timeSpentSec: { increment: spent } }
        });
      }
    }
    return expired.count > 0;
  }

  private async buildReport(tx: any, interviewId: string, userId: string, completedAt: Date) {
    const interview = await tx.interview.findFirst({
      where: { id: interviewId, userId },
      include: {
        questions: {
          include: {
            question: { include: { topic: true, subtopic: true, Pattern: true } },
            submissions: { orderBy: { createdAt: "asc" } }
          },
          orderBy: { position: "asc" }
        }
      }
    });
    if (!interview) throw new Error("INTERVIEW_NOT_FOUND");

    const questions = interview.questions;
    const ratingRows = await tx.userRatingHistory.findMany({
      where: { userId, interviewQuestionId: { in: questions.map((item: any) => item.id) } },
      select: { delta: true, ratingBefore: true, ratingAfter: true },
      orderBy: { createdAt: "asc" }
    });
    const config = interview.configuration && typeof interview.configuration === "object" && !Array.isArray(interview.configuration)
      ? interview.configuration as Record<string, unknown> : {};
    const summary = buildInterviewReportSummary({
      interviewId,
      mode: interview.mode,
      durationSec: interview.durationSec,
      startedAt: interview.startedAt,
      completedAt,
      totalPausedMs: Number(config.totalPausedMs ?? 0),
      questions,
      ratings: ratingRows
    });

    return tx.report.upsert({
      where: { interviewId },
      create: { id: randomUUID(), interviewId, policyVersion: "interview-report-v1", summary },
      update: { policyVersion: "interview-report-v1", summary }
    });
  }

  private async transition(userId: string, interviewId: string, action: "start" | "pause" | "resume" | "complete" | "abandon") {
    const interview = await this.prisma.interview.findFirst({ where: { id: interviewId, userId } });
    if (!interview) return null;

    const now = new Date();
    if (action === "start") {
      if (interview.status !== "CREATED") throw new Error("INVALID_INTERVIEW_TRANSITION");
      const updated = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.interview.updateMany({
          where: { id: interview.id, userId, status: "CREATED" },
          data: {
            status: "ACTIVE",
            startedAt: now,
            expiresAt: interview.durationSec ? new Date(now.getTime() + interview.durationSec * 1000) : null
          }
        });
        if (!changed.count) throw new Error("INVALID_INTERVIEW_TRANSITION");
        const first = await tx.interviewQuestion.findFirst({ where: { interviewId, status: "PENDING" }, orderBy: { position: "asc" } });
        if (first) await tx.interviewQuestion.updateMany({
          where: { id: first.id, status: "PENDING" },
          data: { status: "IN_PROGRESS", startedAt: now }
        });
        return tx.interview.findUnique({ where: { id: interview.id } });
      });
      return updated;
    }

    if (action === "pause") {
      if (interview.status !== "ACTIVE" || (interview.expiresAt && interview.expiresAt <= now)) {
        await this.expireIfNeeded(userId, interviewId, now);
        throw new Error("INVALID_INTERVIEW_TRANSITION");
      }
      const config = interview.configuration && typeof interview.configuration === "object" && !Array.isArray(interview.configuration)
        ? interview.configuration as Record<string, unknown> : {};
      return this.prisma.$transaction(async (tx) => {
        const changed = await tx.interview.updateMany({
          where: { id: interview.id, userId, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          data: { status: "PAUSED", configuration: { ...config, pausedAt: now.toISOString() } as any }
        });
        if (!changed.count) throw new Error("INVALID_INTERVIEW_TRANSITION");
        const activeQuestion = await tx.interviewQuestion.findFirst({ where: { interviewId, status: "IN_PROGRESS" } });
        if (activeQuestion) {
          const spent = activeQuestion.startedAt
            ? Math.max(0, Math.round((now.getTime() - activeQuestion.startedAt.getTime()) / 1000))
            : 0;
          await tx.interviewQuestion.update({
            where: { id: activeQuestion.id },
            data: { timeSpentSec: { increment: spent }, startedAt: null }
          });
        }
        return tx.interview.findUnique({ where: { id: interview.id } });
      });
    }

    if (action === "resume") {
      if (interview.status !== "PAUSED") throw new Error("INVALID_INTERVIEW_TRANSITION");
      const config = interview.configuration && typeof interview.configuration === "object" && !Array.isArray(interview.configuration)
        ? interview.configuration as Record<string, unknown> : {};
      const pausedAt = typeof config.pausedAt === "string" ? new Date(config.pausedAt) : now;
      const pauseResult = calculatePauseExtension(interview.expiresAt, Number.isNaN(pausedAt.getTime()) ? null : pausedAt, now);
      const pauseMs = pauseResult.pauseMs;
      const totalPausedMs = Number(config.totalPausedMs ?? 0) + pauseMs;
      const expiresAt = pauseResult.expiresAt;
      return this.prisma.$transaction(async (tx) => {
        const changed = await tx.interview.updateMany({
          where: { id: interview.id, userId, status: "PAUSED" },
          data: {
            status: "ACTIVE",
            expiresAt,
            configuration: { ...config, pausedAt: null, totalPausedMs } as any
          }
        });
        if (!changed.count) throw new Error("INVALID_INTERVIEW_TRANSITION");
        const activeQuestion = await tx.interviewQuestion.findFirst({ where: { interviewId, status: "IN_PROGRESS" } });
        if (activeQuestion) {
          await tx.interviewQuestion.update({
            where: { id: activeQuestion.id },
            data: { startedAt: now }
          });
        }
        return tx.interview.findUnique({ where: { id: interview.id } });
      });
    }

    if (action === "complete") {
      if (!["ACTIVE", "PAUSED"].includes(interview.status as string)) throw new Error("INVALID_INTERVIEW_TRANSITION");
      if (interview.status === "ACTIVE" && interview.expiresAt && interview.expiresAt <= now) {
        await this.expireIfNeeded(userId, interviewId, now);
        throw new Error("INTERVIEW_EXPIRED");
      }
      return this.prisma.$transaction(async (tx) => {
        const currentConfig = interview.configuration && typeof interview.configuration === "object" && !Array.isArray(interview.configuration)
          ? interview.configuration as Record<string, unknown> : {};
        const pauseStarted = interview.status === "PAUSED" && typeof currentConfig.pausedAt === "string"
          ? new Date(currentConfig.pausedAt) : null;
        const finalPauseMs = pauseStarted && !Number.isNaN(pauseStarted.getTime())
          ? Math.max(0, now.getTime() - pauseStarted.getTime()) : 0;
        const totalPausedMs = Number(currentConfig.totalPausedMs ?? 0) + finalPauseMs;
        const changed = await tx.interview.updateMany({
          where: { id: interview.id, userId, status: interview.status, ...(interview.status === "ACTIVE" ? { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } : {}) },
          data: {
            status: "COMPLETED",
            completedAt: now,
            ...(interview.status === "PAUSED" ? { configuration: { ...currentConfig, pausedAt: null, totalPausedMs } as any } : {})
          }
        });
        if (!changed.count) throw new Error("INVALID_INTERVIEW_TRANSITION");
        await tx.interviewQuestion.updateMany({
          where: { interviewId, status: "PENDING" },
          data: { status: "SKIPPED", finishedAt: now }
        });
        const activeQuestion = await tx.interviewQuestion.findFirst({ where: { interviewId, status: "IN_PROGRESS" } });
        if (activeQuestion) {
          const spent = activeQuestion.startedAt ? Math.max(0, Math.round((now.getTime() - activeQuestion.startedAt.getTime()) / 1000)) : 0;
          await tx.interviewQuestion.update({
            where: { id: activeQuestion.id },
            data: { status: "FAILED", finishedAt: now, timeSpentSec: { increment: spent } }
          });
        }
        await this.buildReport(tx, interviewId, userId, now);
        return tx.interview.findUnique({ where: { id: interview.id } });
      });
    }

    if (["COMPLETED", "ABANDONED", "EXPIRED"].includes(interview.status as string)) {
      throw new Error("INVALID_INTERVIEW_TRANSITION");
    }
    const changed = await this.prisma.interview.updateMany({
      where: { id: interview.id, userId, status: interview.status },
      data: { status: "ABANDONED", abandonedAt: now }
    });
    if (!changed.count) throw new Error("INVALID_INTERVIEW_TRANSITION");
    await this.prisma.interviewQuestion.updateMany({
      where: { interviewId, status: "PENDING" },
      data: { status: "SKIPPED", finishedAt: now }
    });
    const activeQuestion = await this.prisma.interviewQuestion.findFirst({
      where: { interviewId, status: "IN_PROGRESS" }
    });
    if (activeQuestion) {
      const spent = activeQuestion.startedAt
        ? Math.max(0, Math.round((now.getTime() - activeQuestion.startedAt.getTime()) / 1000))
        : 0;
      await this.prisma.interviewQuestion.update({
        where: { id: activeQuestion.id },
        data: { status: "FAILED", finishedAt: now, timeSpentSec: { increment: spent } }
      });
    }
    return this.prisma.interview.findUnique({ where: { id: interview.id } });
  }

  start(userId: string, id: string) { return this.transition(userId, id, "start"); }
  pause(userId: string, id: string) { return this.transition(userId, id, "pause"); }
  resume(userId: string, id: string) { return this.transition(userId, id, "resume"); }
  complete(userId: string, id: string) { return this.transition(userId, id, "complete"); }
  abandon(userId: string, id: string) { return this.transition(userId, id, "abandon"); }
}

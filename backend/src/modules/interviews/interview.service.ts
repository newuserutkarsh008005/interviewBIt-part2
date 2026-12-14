import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";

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

  private async transition(userId: string, interviewId: string, action: "start" | "pause" | "resume" | "complete" | "abandon") {
    const interview = await this.prisma.interview.findFirst({ where: { id: interviewId, userId } });
    if (!interview) return null;

    const now = new Date();
    if (action === "start") {
      if (interview.status !== "CREATED") throw new Error("INVALID_INTERVIEW_TRANSITION");
      const durationSec = interview.durationSec;
      return this.prisma.interview.update({ where: { id: interview.id }, data: { status: "ACTIVE", startedAt: now, expiresAt: durationSec ? new Date(now.getTime() + durationSec * 1000) : null } });
    }
    if (action === "pause") {
      if (interview.status !== "ACTIVE") throw new Error("INVALID_INTERVIEW_TRANSITION");
      return this.prisma.interview.update({ where: { id: interview.id }, data: { status: "PAUSED" } });
    }
    if (action === "resume") {
      if (interview.status !== "PAUSED") throw new Error("INVALID_INTERVIEW_TRANSITION");
      return this.prisma.interview.update({ where: { id: interview.id }, data: { status: "ACTIVE" } });
    }
    if (action === "complete") {
      if (!["ACTIVE", "PAUSED"].includes(interview.status as string)) throw new Error("INVALID_INTERVIEW_TRANSITION");
      return this.prisma.$transaction(async (tx) => {
        const completed = await tx.interview.update({ where: { id: interview.id }, data: { status: "COMPLETED", completedAt: now } });
        return completed;
      });
    }
    if (interview.status === "COMPLETED" || interview.status === "ABANDONED") throw new Error("INVALID_INTERVIEW_TRANSITION");
    return this.prisma.interview.update({ where: { id: interview.id }, data: { status: "ABANDONED", abandonedAt: now } });
  }

  start(userId: string, id: string) { return this.transition(userId, id, "start"); }
  pause(userId: string, id: string) { return this.transition(userId, id, "pause"); }
  resume(userId: string, id: string) { return this.transition(userId, id, "resume"); }
  complete(userId: string, id: string) { return this.transition(userId, id, "complete"); }
  abandon(userId: string, id: string) { return this.transition(userId, id, "abandon"); }
}

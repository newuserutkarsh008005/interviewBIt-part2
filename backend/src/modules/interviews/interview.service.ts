import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { publicInterview } from "../questions/serialize.js";
import { activeQuestions, companiesOf, taxonomyEntry, testsFromRecord } from "../questions/bank.js";
import { learnerContext } from "../intelligence/recommend.js";
import { explainChoice, rankQuestions, SELECTION_POLICY } from "../intelligence/selection.js";
import { stressMetrics } from "./metrics.js";;

export type InterviewMode = "ADAPTIVE" | "COMPANY" | "STRESS";

export class InterviewError extends Error {
  constructor(public code: string, message: string, public status = 409) { super(message); }
}

const OPEN = ["CREATED", "ACTIVE", "PAUSED"] as const;
type Action = "start" | "pause" | "resume" | "next" | "complete" | "abandon";

/** The question being worked on: started and not yet closed. */
const currentOf = (questions: any[]) => questions.find((item) => item.startedAt && !item.finishedAt && item.status !== "PENDING");
const outcomeOf = (item: any) => item.status === "SOLVED" ? "SOLVED" : item.attempts > 0 ? "FAILED" : "SKIPPED";
/** Seconds since the running segment began; zero while paused or before the start. */
const elapsed = (configuration: any, until: Date) =>
  configuration?.segmentStartedAt && !configuration.pausedAt ? Math.max(0, Math.round((until.getTime() - new Date(configuration.segmentStartedAt).getTime()) / 1000)) : 0;
const TX = { maxWait: 20_000, timeout: 20_000 };

/** Moves an overdue running interview to EXPIRED. A paused or not-yet-started one cannot expire. */
export async function expireIfOverdue<T extends { id: string; status: string; expiresAt: Date | null; configuration?: unknown }>(prisma: PrismaClient, interview: T): Promise<T> {
  const now = new Date();
  if (interview.status !== "ACTIVE" || !interview.expiresAt || interview.expiresAt > now) return interview;
  const deadline = interview.expiresAt;
  const expired = await prisma.$transaction(async (tx) => {
    // Include the deadline in the compare-and-set so a stale read cannot expire
    // an interview that was paused/resumed and given a later deadline meanwhile.
    const moved = await tx.interview.updateMany({
      where: { id: interview.id, status: "ACTIVE", expiresAt: { lte: now } },
      data: { status: "EXPIRED" }
    });
    if (!moved.count) return false;
    const questions = await tx.interviewQuestion.findMany({ where: { interviewId: interview.id } });
    const current = currentOf(questions);
    for (const item of questions.filter((question) => !question.finishedAt)) {
      await tx.interviewQuestion.update({
        where: { id: item.id },
        data: {
          status: outcomeOf(item), finishedAt: deadline,
          ...(item.id === current?.id && { timeSpentSec: { increment: elapsed(interview.configuration, deadline) } })
        }
      });
    }
    return true;
  }, TX);
  if (expired) return { ...interview, status: "EXPIRED" };
  // A concurrent transition won; return its current lifecycle fields, not stale state.
  const latest = await prisma.interview.findUnique({
    where: { id: interview.id },
    select: { status: true, expiresAt: true, configuration: true }
  });
  return latest ? { ...interview, ...latest } as T : interview;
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
    const subtopic = await this.prisma.subtopic.upsert({
      where: { slug: subtopicEntry.slug },
      update: { name: subtopicEntry.name, topicId: topic.id },
      create: { id: randomUUID(), topicId: topic.id, slug: subtopicEntry.slug, name: subtopicEntry.name }
    });
    const pattern = await this.prisma.pattern.upsert({
      where: { slug: patternEntry.slug },
      update: { name: patternEntry.name, topicId: topic.id },
      create: { id: randomUUID(), topicId: topic.id, slug: patternEntry.slug, name: patternEntry.name }
    });

    const difficulty = String(record.difficulty || "MEDIUM").toUpperCase();
    const rarityValue = typeof record.rarity === "string" ? record.rarity.toUpperCase() : "COMMON";
    const rarity = rarityValue === "RARE" || rarityValue === "UNCOMMON" ? rarityValue : "COMMON";
    try {
      return await this.prisma.question.create({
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
        subPattern: record.subPattern ?? null, resources: record.resources ?? null,
        // Without its tests a question could be assigned but never judged.
        testCases: {
          create: testsFromRecord(record).map((test: any, index: number) => ({
            id: randomUUID(), position: test.position, isHidden: test.isHidden,
            category: String(record.testCases[index].category ?? "NORMAL").toUpperCase() as any,
            args: test.args ?? [], expected: test.expected
          }))
          }
        }
      });
    } catch (error) {
      // Two interview requests may materialize the same bank question at once.
      if ((error as { code?: string }).code !== "P2002") throw error;
      const raced = await this.prisma.question.findUnique({ where: { slug: record.slug } });
      if (raced) return raced;
      throw error;
    }
  }

  async create(userId: string, mode: InterviewMode, durationSec: number, companySlug?: string) {
    const findOpen = async (db: any) => db.interview.findFirst({ where: { userId, status: { in: [...OPEN] } } });
    let open = await findOpen(this.prisma);
    if (open) open = await expireIfOverdue(this.prisma, open);
    if (open && open.status !== "EXPIRED") return { interview: open, conflict: true };

    let eligible = await activeQuestions();
    if (mode === "COMPANY") {
      const normalizedCompanySlug = companySlug?.trim();
      if (!normalizedCompanySlug) {
        throw new InterviewError("COMPANY_SLUG_REQUIRED", "A company must be selected for COMPANY interviews", 400);
      }
      eligible = eligible.filter((record) => companiesOf(record).includes(normalizedCompanySlug));
      if (!eligible.length) throw new InterviewError("COMPANY_DATA_UNAVAILABLE", "There are no stored questions for this company", 422);
    } else if (companySlug) {
      throw new InterviewError("COMPANY_SLUG_NOT_ALLOWED", "companySlug is only valid for COMPANY interviews", 400);
    }

    const learner = await learnerContext(this.prisma, userId);
    // A stress interview starts from the easiest questions; the others aim at the candidate's rating.
    const context = mode === "STRESS" ? { ...learner.context, targetRating: 0, weak: new Set<string>() } : learner.context;
    const selected = rankQuestions(eligible as any[], context).slice(0, 3) as any[];
    if (!selected.length) throw new InterviewError("NO_QUESTIONS_AVAILABLE", "No questions are available", 422);

    const questions: Array<{ id: string }> = [];
    for (const record of selected) questions.push(await this.ensureQuestion(record));

    return this.prisma.$transaction(async (tx) => {
      // Serialise creation per user: two concurrent requests must not both pass the check.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      const raced = await findOpen(tx);
      if (raced) return { interview: raced, conflict: true };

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
              candidateRating: learner.context.targetRating,
              companySlug: companySlug ?? null,
              policy: SELECTION_POLICY,
              ...explainChoice(selected[index], context)
            }, questionRatingAtSelection: selected[index].rating ?? 1200
          }
        });
      }
      return { interview, conflict: false };
    }, { maxWait: 20_000, timeout: 20_000 });
  }

  private async load(userId: string, interviewId: string) {
    const interview = await this.prisma.interview.findFirst({ where: { id: interviewId, userId } });
    return interview && expireIfOverdue(this.prisma, interview);
  }

  async get(userId: string, interviewId: string) {
    if (!(await this.load(userId, interviewId))) return null;
    const row = await this.prisma.interview.findFirst({
      where: { id: interviewId, userId },
      include: {
        questions: {
          orderBy: { position: "asc" },
          include: {
            question: { include: { topic: true, Subtopic: true, testCases: { orderBy: { position: "asc" } } } },
            submissions: { orderBy: { createdAt: "desc" } }
          }
        }
      }
    });
    if (!row) return null;
    return publicInterview({
      ...row,
      questions: row.questions.map((item: any) => ({ ...item, question: item.question && { ...item.question, subtopic: item.question.Subtopic } }))
    });
  }

  /** How each question was chosen and how it went. */
  async summary(userId: string, interviewId: string) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    const questions = await this.prisma.interviewQuestion.findMany({
      where: { interviewId }, orderBy: { position: "asc" }, include: { question: { select: { slug: true, title: true, difficulty: true } }, UserRatingHistory: true }
    });
    return {
      interviewId, mode: interview.mode, status: interview.status,
      questions: questions.map((item: any) => {
        const reason = item.selectionReason ?? {};
        return {
          position: item.position,
          // A question that has not been reached yet stays unnamed.
          question: item.status === "PENDING" ? null : item.question,
          selection: { policy: reason.policy ?? "selection-v1", ratingAtSelection: item.questionRatingAtSelection, candidateRating: reason.candidateRating ?? null, targetsWeakArea: reason.targetsWeakArea ?? null, seenBefore: reason.seenBefore ?? null },
          status: item.status, attempts: item.attempts, timeSpentSec: item.timeSpentSec,
          ratingDelta: item.UserRatingHistory?.delta ?? null
        };
      })
    };
  }

  /** Timing measures for a finished interview. */
  async stress(userId: string, interviewId: string) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    if (interview.status !== "COMPLETED" && interview.status !== "EXPIRED") {
      throw new InterviewError("REPORT_NOT_AVAILABLE", "Stress measures are available once the interview has finished");
    }
    const questions = await this.prisma.interviewQuestion.findMany({ where: { interviewId }, orderBy: { position: "asc" }, include: { submissions: true } });
    return { interviewId, mode: interview.mode, status: interview.status, ...stressMetrics(interview, questions) };
  }

  async history(userId: string, page: number, limit: number, filter: { mode?: InterviewMode; status?: any } = {}) {
    const where = { userId, ...filter };
    const skip = (page - 1) * limit;
    const [rows, total] = await Promise.all([
      this.prisma.interview.findMany({ where, include: { questions: { orderBy: { position: "asc" } } }, orderBy: { createdAt: "desc" }, skip, take: limit }),
      this.prisma.interview.count({ where })
    ]);
    const items = [];
    for (const row of rows) items.push(publicInterview(await expireIfOverdue(this.prisma, row)));
    return { items, page, limit, total };
  }

  private async transition(userId: string, interviewId: string, action: Action) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;

    const now = new Date();
    const allowed: Record<Action, string[]> = {
      start: ["CREATED"], pause: ["ACTIVE"], resume: ["PAUSED"], next: ["ACTIVE"],
      complete: ["ACTIVE", "PAUSED"], abandon: ["CREATED", "ACTIVE", "PAUSED"]
    };
    const invalid = () => new InterviewError("INVALID_INTERVIEW_TRANSITION", `Cannot ${action} an interview that is ${interview.status.toLowerCase()}`);
    if (!allowed[action].includes(interview.status)) throw invalid();
    const transitionConflict = new Error("INTERVIEW_TRANSITION_CONFLICT");
    try {
      await this.prisma.$transaction(async (tx) => {
      const questions = await tx.interviewQuestion.findMany({ where: { interviewId }, orderBy: { position: "asc" } });
      const current = currentOf(questions);
      const pending = questions.find((item) => item.status === "PENDING" && !item.finishedAt);
      const configuration = { ...((interview.configuration ?? {}) as Record<string, any>) };
      const spent = elapsed(configuration, now);
      const data: Record<string, any> = {};

      const activate = async () => {
        if (pending) await tx.interviewQuestion.update({ where: { id: pending.id }, data: { status: "IN_PROGRESS", startedAt: now } });
      };
      const addTime = async () => {
        // `spent` was captured before transition-specific configuration changes (e.g. pausedAt).
        if (current && spent) await tx.interviewQuestion.update({ where: { id: current.id }, data: { timeSpentSec: { increment: spent } } });
      };

      if (action === "start") {
        Object.assign(data, { status: "ACTIVE", startedAt: now, expiresAt: interview.durationSec ? new Date(now.getTime() + interview.durationSec * 1000) : null });
        configuration.segmentStartedAt = now.toISOString();
      } else if (action === "pause") {
        data.status = "PAUSED";
        configuration.pausedAt = now.toISOString();
      } else if (action === "resume") {
        data.status = "ACTIVE";
        const pausedFor = configuration.pausedAt ? now.getTime() - new Date(configuration.pausedAt).getTime() : 0;
        if (interview.expiresAt) data.expiresAt = new Date(interview.expiresAt.getTime() + pausedFor);
        if (configuration.pausedAt) configuration.pauses = [...(configuration.pauses ?? []), { from: configuration.pausedAt, to: now.toISOString() }];
        configuration.pausedAt = null;
        configuration.segmentStartedAt = now.toISOString();
      } else if (action === "next") {
        if (!pending) throw new InterviewError("NO_NEXT_QUESTION", "This is the last question");
        configuration.segmentStartedAt = now.toISOString();
      } else if (action === "complete") {
        Object.assign(data, { status: "COMPLETED", completedAt: now });
      } else {
        Object.assign(data, { status: "ABANDONED", abandonedAt: now });
      }

      // Guarded by the status read above, so a concurrent change makes this a no-op that rolls back.
      // Lock the row and evaluate the deadline with PostgreSQL's wall clock.
      // Unlike a Date captured in application code, clock_timestamp() is evaluated
      // after any lock wait, so a request cannot pause/advance/complete after expiry.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Interview"
        WHERE "id" = ${interviewId}::uuid
          AND "userId" = ${userId}::uuid
          AND "status" = ${interview.status}::"InterviewStatus"
          AND "updatedAt" = ${interview.updatedAt}
          AND (
            "status" <> 'ACTIVE'::"InterviewStatus"
            OR "expiresAt" IS NULL
            OR "expiresAt" > clock_timestamp()
          )
        FOR UPDATE
      `;
      if (locked.length !== 1) throw transitionConflict;

      const moved = await tx.interview.updateMany({
        // Keep the optimistic version check as a second line of defence.
        where: { id: interviewId, userId, status: interview.status, updatedAt: interview.updatedAt },
        data: {
          ...data,
          configuration,
          updatedAt: new Date(Math.max(now.getTime(), interview.updatedAt.getTime() + 1))
        }
      });
      if (moved.count !== 1) throw transitionConflict;

      if (action === "pause" || action === "abandon") await addTime();
      if (action === "abandon") {
        const unfinished = questions.filter((question) => !question.finishedAt);
        for (const item of unfinished) {
          await tx.interviewQuestion.update({
            where: { id: item.id },
            data: { status: outcomeOf(item), finishedAt: now }
          });
        }
      }
      if (action === "next" && current) {
        await tx.interviewQuestion.update({ where: { id: current.id }, data: { status: outcomeOf(current), finishedAt: now, timeSpentSec: { increment: spent } } });
      }
      if (action === "start" || action === "next" || (action === "resume" && !current)) await activate();
      if (action === "complete") {
        await addTime();
        const unfinished = questions.filter((question) => !question.finishedAt);
        for (const item of unfinished) {
          await tx.interviewQuestion.update({ where: { id: item.id }, data: { status: outcomeOf(item), finishedAt: now } });
        }
      }
      }, TX);
    } catch (error) {
      if (error !== transitionConflict) throw error;
      // Re-read after a failed compare-and-set. If the deadline elapsed while this
      // request was waiting, materialize EXPIRED rather than returning a stale
      // transition error or allowing the requested action to proceed.
      const latest = await this.load(userId, interviewId);
      if (latest?.status === "EXPIRED") {
        throw new InterviewError("INTERVIEW_EXPIRED", "The interview timer has expired");
      }
      throw invalid();
    }
    return this.get(userId, interviewId);
  }

  start(userId: string, id: string) { return this.transition(userId, id, "start"); }
  pause(userId: string, id: string) { return this.transition(userId, id, "pause"); }
  resume(userId: string, id: string) { return this.transition(userId, id, "resume"); }
  next(userId: string, id: string) { return this.transition(userId, id, "next"); }
  complete(userId: string, id: string) { return this.transition(userId, id, "complete"); }
  abandon(userId: string, id: string) { return this.transition(userId, id, "abandon"); }

  async report(userId: string, interviewId: string) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    if (interview.status !== "COMPLETED" && interview.status !== "EXPIRED") {
      throw new InterviewError("REPORT_NOT_AVAILABLE", "A report is available once the interview has finished");
    }
    const stored = await this.prisma.report.findUnique({ where: { interviewId } });
    if (stored) return stored;

    const questions = await this.prisma.interviewQuestion.findMany({
      where: { interviewId },
      orderBy: { position: "asc" },
      include: { question: { include: { topic: true } }, submissions: true, UserRatingHistory: true }
    });
    const summary = buildReport(interview, questions);
    try {
      return await this.prisma.report.create({ data: { id: randomUUID(), interviewId, policyVersion: "report-v1.0", summary } });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      return this.prisma.report.findUnique({ where: { interviewId } });
    }
  }
}

export function buildReport(interview: { status: string; mode: string }, questions: any[]) {
  const sum = (items: any[], pick: (item: any) => number) => items.reduce((total, item) => total + pick(item), 0);
  const count = (status: string) => questions.filter((item) => item.status === status).length;
  // Only graded official submissions count.
  const official = questions.flatMap((item) => (item.submissions ?? []).filter((row: any) => row.kind === "SUBMIT" && row.status === "COMPLETED"));
  const verdicts: Record<string, number> = {};
  for (const row of official) verdicts[row.verdict] = (verdicts[row.verdict] ?? 0) + 1;
  const topics = new Map<string, any[]>();
  for (const item of questions) {
    const name = item.question.topic?.name ?? "Unknown";
    topics.set(name, [...(topics.get(name) ?? []), item]);
  }
  const changes = questions.flatMap((item) => item.UserRatingHistory ? [item.UserRatingHistory] : [])
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const solved = count("SOLVED");
  return {
    status: interview.status,
    mode: interview.mode,
    totals: { questions: questions.length, solved, failed: count("FAILED"), skipped: questions.length - solved - count("FAILED") },
    accuracy: questions.length ? solved / questions.length : 0,
    attempts: sum(questions, (item) => item.attempts),
    submissions: official.length,
    timeSpentSec: sum(questions, (item) => item.timeSpentSec),
    verdicts,
    topics: [...topics].map(([topic, items]) => ({
      topic,
      questions: items.length,
      solved: items.filter((item) => item.status === "SOLVED").length,
      attempts: sum(items, (item) => item.attempts),
      timeSpentSec: sum(items, (item) => item.timeSpentSec)
    })),
    rating: {
      before: changes[0]?.ratingBefore ?? null,
      after: changes.at(-1)?.ratingAfter ?? null,
      delta: sum(changes, (row) => row.delta)
    },
    questions: questions.map((item) => ({
      position: item.position, slug: item.question.slug, title: item.question.title, difficulty: item.question.difficulty,
      status: item.status, attempts: item.attempts, timeSpentSec: item.timeSpentSec, finalVerdict: item.finalVerdict
    }))
  };
}

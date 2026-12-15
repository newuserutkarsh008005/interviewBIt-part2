/*
 * Unrated practice on the public question bank. Nothing here touches interviews, ratings or mastery.
 */
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, isMissingSchema, pageShape, parse, FeatureUnavailableError } from "../../common/http.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "../execution/onlinecompiler.provider.js";
import { isJudgedLanguage, judge, toStoredVerdict, UnjudgeableQuestionError, type JudgeResult } from "../execution/judge.js";
import { findActive, testsFromRecord } from "../questions/bank.js";
import { publicSubmission } from "../questions/serialize.js";
import { recommend } from "../intelligence/recommend.js";
import { loadAttempts, solveSummary, streaks } from "../analytics/activity.js";

const LANGUAGES = { python: "PYTHON", javascript: "JAVASCRIPT", c: "C", cpp: "CPP", java: "JAVA" } as const;
const filterShape = {
  topic: z.string().max(100).optional(),
  subtopic: z.string().max(100).optional(),
  pattern: z.string().max(100).optional(),
  company: z.string().max(100).optional(),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional()
};

/** Practice needs its own tables; say so plainly when the migration has not been applied. */
const stored = <T>(work: PromiseLike<T>): Promise<T> => Promise.resolve(work).catch((error) => {
  if (isMissingSchema(error)) throw new FeatureUnavailableError("Practice needs a database migration that has not been applied");
  throw error;
});

const publicSession = (row: any) => ({
  id: row.id, status: row.status, filters: row.filters, createdAt: row.createdAt, endedAt: row.endedAt,
  ...(row.submissions && { submissions: row.submissions.map(publicPractice) })
});
const publicPractice = (row: any) => {
  const { interviewQuestionId: _none, ...rest } = publicSubmission(row);
  return { ...rest, questionSlug: row.questionSlug, sessionId: row.sessionId };
};

export function createPracticeRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const provider = new OnlineCompilerProvider({
    baseUrl: env.ONLINECOMPILER_BASE_URL, apiKey: env.ONLINECOMPILER_API_KEY ?? "", timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT
  });
  const notFound = (res: any) => fail(res, 404, "NOT_FOUND", "Practice record not found");
  router.param("id", (_req, res, next, id) => (z.string().uuid().safeParse(id).success ? next() : void notFound(res)));

  router.get("/next", auth, async (req, res) => {
    const query = parse(res, z.object({ ...filterShape, limit: z.coerce.number().int().min(1).max(20).default(1) }), req.query);
    if (!query) return;
    const { limit, ...filter } = query;
    res.json({ data: await recommend(prisma, req.user!.id, filter, limit) });
  });

  router.post("/sessions", auth, csrf, async (req, res) => {
    const filters = parse(res, z.strictObject(filterShape), req.body);
    if (!filters) return;
    const session = await stored(prisma.practiceSession.create({ data: { id: randomUUID(), userId: req.user!.id, filters } }));
    res.status(201).json({ data: { ...publicSession(session), recommendation: await recommend(prisma, req.user!.id, filters, 1) } });
  });

  router.get("/sessions", auth, async (req, res) => {
    const query = parse(res, z.object(pageShape), req.query);
    if (!query) return;
    const where = { userId: req.user!.id };
    const [items, total] = await stored(Promise.all([
      prisma.practiceSession.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.practiceSession.count({ where })
    ]));
    res.json({ data: { items: items.map(publicSession), ...query, total } });
  });

  const ownSession = (userId: string, id: string) => stored(prisma.practiceSession.findFirst({
    where: { id, userId }, include: { submissions: { orderBy: { createdAt: "desc" } } }
  }));

  router.get("/sessions/:id", auth, async (req, res) => {
    const session = await ownSession(req.user!.id, String(req.params.id));
    if (!session) return notFound(res);
    res.json({ data: publicSession(session) });
  });

  router.post("/sessions/:id/end", auth, csrf, async (req, res) => {
    const id = String(req.params.id);
    if (!(await ownSession(req.user!.id, id))) return notFound(res);
    await prisma.practiceSession.updateMany({ where: { id, userId: req.user!.id, status: "ACTIVE" }, data: { status: "ENDED", endedAt: new Date() } });
    res.json({ data: publicSession(await ownSession(req.user!.id, id)) });
  });

  const submissionSchema = z.object({
    questionSlug: z.string().min(1).max(200),
    sessionId: z.string().uuid().optional(),
    kind: z.enum(["RUN", "SUBMIT"]),
    language: z.enum(["c", "cpp", "java", "python", "javascript"]),
    sourceCode: z.string().min(1).refine((code) => Buffer.byteLength(code, "utf8") <= env.ONLINECOMPILER_MAX_SOURCE_BYTES, "Source code is too large"),
    idempotencyKey: z.string().min(1).max(200).optional()
  });

  router.post("/submissions", auth, csrf, async (req, res) => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") return fail(res, 503, "EXECUTION_PROVIDER_DISABLED", "OnlineCompiler execution is not enabled");
    const body = parse(res, submissionSchema, req.body);
    if (!body) return;
    const userId = req.user!.id;
    const { kind, language, sourceCode, questionSlug, sessionId } = body;
    const headerKey = body.idempotencyKey === undefined ? req.header("Idempotency-Key") : undefined;
    if (headerKey !== undefined && (headerKey.length < 1 || headerKey.length > 200)) {
      return fail(res, 400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must contain between 1 and 200 characters");
    }
    const key = body.idempotencyKey ?? headerKey ?? randomUUID();

    const existing = await stored(prisma.practiceSubmission.findFirst({ where: { userId, idempotencyKey: key } }));
    if (existing) {
      if (existing.sourceCode !== sourceCode || existing.kind !== kind || existing.questionSlug !== questionSlug || existing.language !== LANGUAGES[language]) {
        return fail(res, 409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was used for a different submission");
      }
      if (existing.status === "RUNNING") return fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
      return void res.json({ data: publicPractice(existing) });
    }

    const record = await findActive(questionSlug);
    if (!record) return fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
    if (!isJudgedLanguage(language)) return fail(res, 400, "UNSUPPORTED_LANGUAGE", "Questions are judged in Python and JavaScript only");
    const all = testsFromRecord(record);
    const tests = kind === "RUN" ? all.filter((test: any) => !test.isHidden) : all;
    if (!tests.length || tests.length > env.ONLINECOMPILER_MAX_TEST_CASES) return fail(res, 422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");

    let pending;
    try {
      const created = await prisma.$transaction(async (tx) => {
        if (sessionId) {
          // Serialize submission creation with /sessions/:id/end. The lock makes
          // the ACTIVE check and pending row insertion one atomic operation.
          const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
            SELECT "id", "status"
            FROM "PracticeSession"
            WHERE "id" = ${sessionId}::uuid
              AND "userId" = ${userId}::uuid
            FOR UPDATE
          `;
          if (locked.length !== 1) return { outcome: "NOT_FOUND" as const };
          if (locked[0]!.status !== "ACTIVE") return { outcome: "ENDED" as const };
        }
        const submission = await tx.practiceSubmission.create({
          data: { id: randomUUID(), userId, sessionId, questionSlug, kind, language: LANGUAGES[language], sourceCode, idempotencyKey: key, status: "RUNNING" }
        });
        return { outcome: "CREATED" as const, submission };
      });
      if (created.outcome === "NOT_FOUND") return notFound(res);
      if (created.outcome === "ENDED") return fail(res, 409, "PRACTICE_SESSION_ENDED", "This practice session has ended");
      pending = created.submission;
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      return fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
    }

    let result: JudgeResult;
    try {
      result = await judge(provider, { language, sourceCode, question: record, tests });
    } catch (error) {
      await prisma.practiceSubmission.update({ where: { id: pending.id }, data: { status: "FAILED", verdict: "INTERNAL_ERROR", evaluatedAt: new Date() } }).catch(() => {});
      if (error instanceof OnlineCompilerProviderError) return fail(res, error.statusCode, error.code, error.message);
      if (error instanceof UnjudgeableQuestionError) return fail(res, 422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");
      return fail(res, 502, "SUBMISSION_EXECUTION_FAILED", "Submission execution failed");
    }

    const verdict = toStoredVerdict(result.verdict);
    const run = kind === "RUN";
    const completed = await prisma.practiceSubmission.update({
      where: { id: pending.id },
      data: {
        status: verdict === "INTERNAL_ERROR" ? "FAILED" : "COMPLETED", verdict,
        passedTests: result.passed, totalTests: result.total, runtimeMs: result.runtimeMs, memoryKb: result.memoryKb,
        stdout: run ? result.tests.map((test) => `Test ${test.position}: ${test.verdict}${"actual" in test ? ` -> ${JSON.stringify(test.actual)}` : ""}${test.error ? ` (${test.error})` : ""}`).join("\n") : null,
        stderr: run ? result.stderr || null : null,
        compileOutput: run && verdict === "COMPILATION_ERROR" ? result.stderr : null,
        evaluatedAt: new Date()
      }
    });
    res.json({
      data: {
        ...publicPractice(completed),
        tests: result.tests.filter((test) => !test.hidden).map(({ position, verdict: outcome, actual }) => ({ position, verdict: outcome, ...(run && { actual }) }))
      }
    });
  });

  router.get("/submissions", auth, async (req, res) => {
    const query = parse(res, z.object({ ...pageShape, questionSlug: z.string().max(200).optional(), sessionId: z.string().uuid().optional(), kind: z.enum(["RUN", "SUBMIT"]).optional() }), req.query);
    if (!query) return;
    const { page, limit, ...filter } = query;
    const where = { userId: req.user!.id, ...filter };
    const [items, total] = await stored(Promise.all([
      prisma.practiceSubmission.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
      prisma.practiceSubmission.count({ where })
    ]));
    res.json({ data: { items: items.map(publicPractice), page, limit, total } });
  });

  router.get("/submissions/:id", auth, async (req, res) => {
    const row = await stored(prisma.practiceSubmission.findFirst({ where: { id: String(req.params.id), userId: req.user!.id } }));
    if (!row) return notFound(res);
    res.json({ data: publicPractice(row) });
  });

  router.get("/statistics", auth, async (req, res) => {
    const attempts = (await loadAttempts(prisma, req.user!.id)).filter((row) => row.source === "practice");
    const summary = solveSummary(attempts);
    res.json({
      data: {
        runs: attempts.filter((row) => row.kind === "RUN").length,
        officialSubmissions: summary.submissions,
        questionsAttempted: summary.attempted.size,
        questionsSolved: summary.solved.size,
        accuracy: summary.accuracy,
        streak: streaks(attempts)
      }
    });
  });

  return router;
}

import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireCsrf } from "../../middleware/security.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "../execution/onlinecompiler.provider.js";
import { isJudgedLanguage, judge, toStoredVerdict, UnjudgeableQuestionError, type JudgeResult } from "../execution/judge.js";
import { RatingAndMasteryService } from "../intelligence/rating.service.js";
import { expireIfOverdue } from "../interviews/interview.service.js";
import { publicSubmission } from "../questions/serialize.js";

const fail = (res: any, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } });
const LANGUAGES = { python: "PYTHON", javascript: "JAVASCRIPT", c: "C", cpp: "CPP", java: "JAVA" } as const;

export function createSubmissionRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const provider = new OnlineCompilerProvider({
    baseUrl: env.ONLINECOMPILER_BASE_URL,
    apiKey: env.ONLINECOMPILER_API_KEY ?? "",
    timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT
  });
  const ratingService = new RatingAndMasteryService(prisma);

  const schema = z.object({
    interviewQuestionId: z.string().uuid(),
    kind: z.enum(["RUN", "SUBMIT"]),
    language: z.enum(["c", "cpp", "java", "python", "javascript"]),
    sourceCode: z.string().min(1).refine((code) => Buffer.byteLength(code, "utf8") <= env.ONLINECOMPILER_MAX_SOURCE_BYTES, "Source code is too large"),
    idempotencyKey: z.string().min(1).max(200).optional()
  });

  router.post("/", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") {
      fail(res, 503, "EXECUTION_PROVIDER_DISABLED", "OnlineCompiler execution is not enabled");
      return;
    }
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_SUBMISSION", message: "Invalid submission request", details: parsed.error.issues } });
      return;
    }
    const { kind, language, sourceCode, idempotencyKey } = parsed.data;

    const interviewQuestion = await prisma.interviewQuestion.findUnique({
      where: { id: parsed.data.interviewQuestionId },
      include: { interview: true, question: { include: { testCases: { orderBy: { position: "asc" } } } } }
    });
    if (!interviewQuestion || interviewQuestion.interview.userId !== req.user!.id) {
      fail(res, 404, "INTERVIEW_QUESTION_NOT_FOUND", "Interview question not found");
      return;
    }

    // A repeated request gets the stored outcome, even if the interview has since ended.
    if (idempotencyKey) {
      const existing = await prisma.codeSubmission.findFirst({ where: { interviewQuestionId: interviewQuestion.id, idempotencyKey } });
      if (existing) {
        if (existing.sourceCode !== sourceCode || existing.kind !== kind || existing.language !== LANGUAGES[language]) {
          fail(res, 409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was used for a different submission");
          return;
        }
        if (existing.status === "RUNNING") {
          fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
          return;
        }
        res.json({ data: publicSubmission(existing) });
        return;
      }
    }

    const interview = await expireIfOverdue(prisma, interviewQuestion.interview);
    if (interview.status === "EXPIRED" || (interview.status === "ACTIVE" && interview.expiresAt && interview.expiresAt <= new Date())) {
      fail(res, 409, "INTERVIEW_EXPIRED", "The interview timer has expired");
      return;
    }
    if (interview.status !== "ACTIVE") {
      fail(res, 409, "INTERVIEW_NOT_ACTIVE", "Start the interview before submitting code");
      return;
    }
    if (interviewQuestion.finishedAt || interviewQuestion.status === "PENDING") {
      fail(res, 409, "QUESTION_NOT_ACTIVE", "This is not the current question");
      return;
    }
    if (!isJudgedLanguage(language)) {
      fail(res, 400, "UNSUPPORTED_LANGUAGE", "Interview questions are judged in Python and JavaScript only");
      return;
    }

    const all = interviewQuestion.question.testCases;
    const tests = kind === "RUN" ? all.filter((test) => test.isHidden === false) : all;
    if (!tests.length || tests.length > env.ONLINECOMPILER_MAX_TEST_CASES) {
      fail(res, 422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");
      return;
    }

    let pending;
    try {
      pending = await prisma.codeSubmission.create({
        data: {
          id: randomUUID(), interviewQuestionId: interviewQuestion.id, kind,
          idempotencyKey: idempotencyKey ?? randomUUID(), language: LANGUAGES[language],
          sourceCode, status: "RUNNING", userId: req.user!.id, passedTests: 0, totalTests: 0
        }
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
      return;
    }
    const markFailed = () => prisma.codeSubmission
      .update({ where: { id: pending.id }, data: { status: "FAILED", verdict: "INTERNAL_ERROR", evaluatedAt: new Date() } })
      .catch(() => {});

    let result: JudgeResult;
    try {
      result = await judge(provider, { language, sourceCode, question: interviewQuestion.question, tests });
    } catch (error) {
      await markFailed();
      if (error instanceof OnlineCompilerProviderError) fail(res, error.statusCode, error.code, error.message);
      else if (error instanceof UnjudgeableQuestionError) fail(res, 422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");
      else fail(res, 502, "SUBMISSION_EXECUTION_FAILED", "Submission execution failed");
      return;
    }

    // The interview may have been paused, ended or timed out while the code ran.
    const fresh = await prisma.interview.findUnique({ where: { id: interview.id } });
    if (!fresh || fresh.status !== "ACTIVE" || (fresh.expiresAt && fresh.expiresAt <= new Date())) {
      await markFailed();
      fail(res, 409, "INTERVIEW_STATE_CHANGED", "Interview is no longer active");
      return;
    }

    const verdict = toStoredVerdict(result.verdict);
    const graded = verdict !== "INTERNAL_ERROR";
    // Only a RUN stores program output: it has seen nothing but visible tests.
    const run = kind === "RUN";
    const output = run
      ? result.tests.map((test) => `Test ${test.position}: ${test.verdict}${"actual" in test ? ` -> ${JSON.stringify(test.actual)}` : ""}${test.error ? ` (${test.error})` : ""}`).join("\n")
      : null;

    // Finalize under a compare-and-set on the interview row. Lifecycle transitions use
    // the same updatedAt token, so completion/abandonment cannot close a question between
    // this state check and the submission/question writes.
    const stateChanged = new Error("INTERVIEW_STATE_CHANGED");
    let completed;
    try {
      completed = await prisma.$transaction(async (tx) => {
        // Check the deadline using the database clock only after acquiring the row lock.
        // A submission may have finished before expiry but waited here until after it.
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Interview"
          WHERE "id" = ${interview.id}::uuid
            AND "userId" = ${req.user!.id}::uuid
            AND "status" = 'ACTIVE'::"InterviewStatus"
            AND "updatedAt" = ${fresh.updatedAt}
            AND ("expiresAt" IS NULL OR "expiresAt" > clock_timestamp())
          FOR UPDATE
        `;
        if (locked.length !== 1) return null;

        const finalizedAt = new Date();
        const guarded = await tx.interview.updateMany({
          where: {
            id: interview.id,
            status: "ACTIVE",
            updatedAt: fresh.updatedAt,
            ...(fresh.expiresAt ? { expiresAt: { gt: finalizedAt } } : {})
          },
          data: { updatedAt: new Date(Math.max(finalizedAt.getTime(), fresh.updatedAt.getTime() + 1)) }
        });
        if (guarded.count !== 1) return null;

        if (kind === "SUBMIT" && graded) {
          const questionMoved = await tx.interviewQuestion.updateMany({
            where: {
              id: interviewQuestion.id,
              interviewId: interview.id,
              finishedAt: null,
              status: { in: ["IN_PROGRESS", "SOLVED"] }
            },
            data: {
              attempts: { increment: 1 },
              status: verdict === "ACCEPTED" || interviewQuestion.status === "SOLVED" ? "SOLVED" : "IN_PROGRESS",
              submittedAt: finalizedAt,
              finalVerdict: interviewQuestion.status === "SOLVED" ? "ACCEPTED" : verdict
            }
          });
          if (questionMoved.count !== 1) throw stateChanged;
        } else {
          const stillCurrent = await tx.interviewQuestion.findFirst({
            where: {
              id: interviewQuestion.id,
              interviewId: interview.id,
              finishedAt: null,
              status: { in: ["IN_PROGRESS", "SOLVED"] }
            },
            select: { id: true }
          });
          if (!stillCurrent) throw stateChanged;
        }

        const saved = await tx.codeSubmission.update({
          where: { id: pending.id },
          data: {
            status: graded ? "COMPLETED" : "FAILED", verdict,
            passedTests: result.passed, totalTests: result.total,
            stdout: output, stderr: run ? result.stderr || null : null,
            compileOutput: run && verdict === "COMPILATION_ERROR" ? result.stderr : null,
            runtimeMs: result.runtimeMs, memoryKb: result.memoryKb, executionTime: result.runtimeMs, memoryUsed: result.memoryKb,
            diagnostics: { results: result.tests.map(({ position, hidden, verdict: outcome }) => ({ position, hidden, verdict: outcome })) },
            providerStatus: "success", evaluatedAt: finalizedAt
          }
        });
        // Keep the rating/history transaction inside the same lifecycle lock so a
        // concurrent completion cannot publish a report before this rating is recorded.
        if (kind === "SUBMIT" && graded) await ratingService.handleSubmissionCompleted(saved, tx);
        return saved;
      }, { maxWait: 20_000, timeout: 20_000 });
    } catch (error) {
      await markFailed();
      if (error !== stateChanged) throw error;
      completed = null;
    }

    if (!completed) {
      await markFailed();
      fail(res, 409, "INTERVIEW_STATE_CHANGED", "Interview is no longer active");
      return;
    }

    res.json({
      data: {
        ...publicSubmission(completed),
        tests: result.tests.filter((test) => !test.hidden).map(({ position, verdict: outcome, actual }) => ({ position, verdict: outcome, ...(run && { actual }) }))
      }
    });
  });

  router.get("/", requireAuth(prisma, env), async (req, res) => {
    const page = Math.max(1, Math.trunc(Number(req.query.page)) || 1);
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(req.query.limit)) || 20));
    const filter = z.object({ interviewId: z.string().uuid().optional(), interviewQuestionId: z.string().uuid().optional(), kind: z.enum(["RUN", "SUBMIT"]).optional() }).safeParse(req.query);
    if (!filter.success) return void fail(res, 400, "INVALID_REQUEST", "Invalid request");
    const { interviewId, interviewQuestionId, kind } = filter.data;
    const where = { userId: req.user!.id, interviewQuestionId, kind, ...(interviewId && { interviewQuestion: { interviewId } }) };
    const [items, total] = await Promise.all([
      prisma.codeSubmission.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
      prisma.codeSubmission.count({ where })
    ]);
    res.json({ data: { items: items.map(publicSubmission), page, limit, total } });
  });

  router.get("/:id", requireAuth(prisma, env), async (req, res) => {
    const id = String(req.params.id);
    const row = z.string().uuid().safeParse(id).success ? await prisma.codeSubmission.findFirst({ where: { id, userId: req.user!.id } }) : null;
    if (!row) return void fail(res, 404, "SUBMISSION_NOT_FOUND", "Submission not found");
    res.json({ data: publicSubmission(row) });
  });

  return router;
}

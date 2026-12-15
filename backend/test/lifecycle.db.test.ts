// The whole candidate flow over HTTP with real authentication and a real PostgreSQL.
// Only OnlineCompiler is replaced, by local python3 and node. Runs only against TEST_DATABASE_URL.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { bySlug } from "./helpers/bank.js";

vi.mock("../src/modules/execution/onlinecompiler.provider.js", async (original) => {
  const { localProvider } = await import("./helpers/local-provider.js");
  return { ...(await original<object>()), OnlineCompilerProvider: class { run = localProvider.run; } };
});

// Keep this lifecycle suite deterministic and independent of unrelated malformed
// question-bank records. The production service still reads the real bank API;
// this test supplies three complete, known-good Linked List records.
vi.mock("../src/modules/questions/bank.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/modules/questions/bank.js")>();
  const { bySlug: fixtureBySlug } = await import("./helpers/bank.js");
  const fixtures = ["reverse-linked-list", "middle-of-the-linked-list", "linked-list-cycle"]
    .map((slug) => fixtureBySlug(slug))
    .filter(Boolean);
  return { ...actual, activeQuestions: async () => fixtures };
});

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\\.0\\.0\\.1|localhost)[:/]/.test(url)) throw new Error("This suite writes a lot; TEST_DATABASE_URL must be a local database");

const env = loadEnvironment({
  NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "test-access", CSRF_SECRET: "test-csrf", COOKIE_SECURE: "false",
  EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_API_KEY: "unused", RATE_LIMIT_MAX_REQUESTS: "100000", LOG_LEVEL: "silent"
});
const prisma = createPrismaClient(url);
const app = createApp(prisma, env);

async function signIn() {
  const user = await prisma.user.create({ data: { authSubject: `life|${randomUUID()}` } });
  const session = await new AuthService(prisma, env).createSession(user, {});
  const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  // A new app per submission keeps the 20-per-window execution limiter out of the way.
  const get = (path: string) => request(createApp(prisma, env)).get(`/api/v1${path}`).set("cookie", cookie);
  const post = (path: string, body: object = {}) => request(createApp(prisma, env)).post(`/api/v1${path}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body);
  return { user, session, csrf, get, post };
}
type Client = Awaited<ReturnType<typeof signIn>>;

const solve = (question: any, language: "python" | "javascript") => bySlug(question.slug).referenceSolution[language] as string;
const wrong = (question: any) => `def ${bySlug(question.slug).functionName}(*args):\\n    return "wrong"`;
const submit = (who: Client, item: any, sourceCode: string, extra: object = {}) =>
  who.post("/submissions", { interviewQuestionId: item.id, kind: "SUBMIT", language: "python", sourceCode, ...extra });
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
const patchClock = async (id: string, patch: Record<string, unknown>, data: object = {}) => {
  const row = await prisma.interview.findUniqueOrThrow({ where: { id } });
  await prisma.interview.update({ where: { id }, data: { ...data, configuration: { ...(row.configuration as object), ...patch } as never } });
};
const NOTHING_PRIVATE = /referenceSolution|interviewerIntent|testCases|selectionReason|diagnostics|providerStatus|failureModes|commonMistakes/;

afterAll(() => prisma.$disconnect());

describe("interview lifecycle", () => {
  let a: Client, b: Client, interview: any;
  const load = async () => (interview = (await a.get(`/interviews/${interview.id}`)).body.data);

  beforeAll(async () => { a = await signIn(); b = await signIn(); });

  it("creates one interview even when asked twice at once", async () => {
    const both = await Promise.all([1, 2].map(() => a.post("/interviews", { mode: "ADAPTIVE", durationSec: 600 })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    interview = both.find((r) => r.status === 201)!.body.data;
    expect(interview).toMatchObject({ status: "CREATED", durationSec: 600 });
    expect(interview.questions).toHaveLength(3);
    expect(JSON.stringify(interview)).not.toMatch(NOTHING_PRIVATE);
    expect((await submit(a, interview.questions[0], "x")).body.error.code).toBe("INTERVIEW_NOT_ACTIVE");
  }, 30_000);

  it("starts, activating only the first question", async () => {
    const { body } = await a.post(`/interviews/${interview.id}/start`);
    interview = body.data;
    expect(interview.questions.map((q: any) => q.status)).toEqual(["IN_PROGRESS", "PENDING", "PENDING"]);
    expect(interview.remainingSec).toBeGreaterThan(595);
    expect((await a.post(`/interviews/${interview.id}/start`)).status).toBe(409);
    expect((await submit(a, interview.questions[1], "x")).body.error.code).toBe("QUESTION_NOT_ACTIVE");
  });

  it("RUN neither counts as an attempt nor changes the rating", async () => {
    const item = interview.questions[0];
    const { body } = await a.post("/submissions", { interviewQuestionId: item.id, kind: "RUN", language: "javascript", sourceCode: solve(item.question, "javascript") });
    expect(body.data).toMatchObject({ verdict: "ACCEPTED", totalTests: 2 });
    await load();
    expect(interview.questions[0]).toMatchObject({ attempts: 0, status: "IN_PROGRESS" });
    expect(await prisma.userRatingHistory.count({ where: { userId: a.user.id } })).toBe(0);
  });

  it("excludes paused time and moves the deadline by it", async () => {
    await patchClock(interview.id, { segmentStartedAt: ago(30).toISOString() });
    const paused = (await a.post(`/interviews/${interview.id}/pause`)).body.data;
    expect(paused.status).toBe("PAUSED");
    expect(paused.questions[0].timeSpentSec).toBeGreaterThanOrEqual(30);
    expect((await submit(a, paused.questions[0], "x")).body.error.code).toBe("INTERVIEW_NOT_ACTIVE");

    await patchClock(interview.id, { pausedAt: ago(100).toISOString() });
    const resumed = (await a.post(`/interviews/${interview.id}/resume`)).body.data;
    const gained = (new Date(resumed.expiresAt).getTime() - new Date(paused.expiresAt).getTime()) / 1000;
    expect(gained).toBeGreaterThanOrEqual(100);
    expect(gained).toBeLessThan(110);
    expect(resumed.questions[0].timeSpentSec).toBe(paused.questions[0].timeSpentSec);
    interview = resumed;
  });

  it("grades official submissions and rates a question once", async () => {
    const item = interview.questions[0];
    const first = await submit(a, item, solve(item.question, "python"), { idempotencyKey: "one" });
    expect(first.body.data).toMatchObject({ verdict: "ACCEPTED", passedTests: 8, totalTests: 8 });
    expect((await submit(a, item, solve(item.question, "python"), { idempotencyKey: "one" })).body.data.id).toBe(first.body.data.id);
    await submit(a, item, solve(item.question, "javascript"), { language: "javascript" });
    await load();
    expect(interview.questions[0]).toMatchObject({ status: "SOLVED", attempts: 2 });
    const history = await prisma.userRatingHistory.findMany({ where: { userId: a.user.id } });
    expect(history).toHaveLength(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: a.user.id } })).rating).toBe(history[0]!.ratingAfter);
  }, 30_000);

  it("advances through the questions and closes them", async () => {
    expect((await a.get(`/interviews/${interview.id}/report`)).body.error.code).toBe("REPORT_NOT_AVAILABLE");
    interview = (await a.post(`/interviews/${interview.id}/next`)).body.data;
    expect(interview.questions.map((q: any) => q.status)).toEqual(["SOLVED", "IN_PROGRESS", "PENDING"]);
    expect((await submit(a, interview.questions[0], "x")).body.error.code).toBe("QUESTION_NOT_ACTIVE");
    expect((await submit(a, interview.questions[1], wrong(interview.questions[1].question))).body.data.verdict).toBe("WRONG_ANSWER");
    const concurrentNext = await Promise.all([
      a.post(`/interviews/${interview.id}/next`),
      a.post(`/interviews/${interview.id}/next`)
    ]);
    expect(concurrentNext.map((response) => response.status).sort()).toEqual([200, 409]);
    interview = concurrentNext.find((response) => response.status === 200)!.body.data;
    expect(interview.questions.map((q: any) => q.status)).toEqual(["SOLVED", "FAILED", "IN_PROGRESS"]);
    expect((await a.post(`/interviews/${interview.id}/next`)).body.error.code).toBe("NO_NEXT_QUESTION");
    interview = (await a.post(`/interviews/${interview.id}/complete`)).body.data;
    expect(interview.status).toBe("COMPLETED");
    expect(interview.questions.map((q: any) => q.status)).toEqual(["SOLVED", "FAILED", "SKIPPED"]);
    expect((await submit(a, interview.questions[2], "x")).body.error.code).toBe("INTERVIEW_NOT_ACTIVE");
    expect((await a.post(`/interviews/${interview.id}/abandon`)).status).toBe(409);
    expect(JSON.stringify(interview)).not.toMatch(NOTHING_PRIVATE);
  }, 30_000);

  it("reports what was recorded, the same way every time", async () => {
    const [first, second] = await Promise.all([1, 2].map(() => a.get(`/interviews/${interview.id}/report`)));
    expect(second!.body.data).toEqual(first!.body.data);
    expect(await prisma.report.count({ where: { interviewId: interview.id } })).toBe(1);
    const history = await prisma.userRatingHistory.findMany({ where: { userId: a.user.id }, orderBy: { createdAt: "asc" } });
    expect(first!.body.data.summary).toMatchObject({
      status: "COMPLETED",
      totals: { questions: 3, solved: 1, failed: 1, skipped: 1 },
      accuracy: 1 / 3,
      attempts: 3,
      submissions: 3,
      verdicts: { ACCEPTED: 2, WRONG_ANSWER: 1 },
      topics: [{ topic: "Linked List", questions: 3, solved: 1, attempts: 3 }],
      rating: { before: history[0]!.ratingBefore, after: history.at(-1)!.ratingAfter, delta: history.reduce((sum, row) => sum + row.delta, 0) }
    });
    expect(first!.body.data.summary.timeSpentSec).toBe(interview.questions.reduce((sum: number, q: any) => sum + q.timeSpentSec, 0));
  });

  it("keeps one user out of another's records", async () => {
    for (const response of [await b.get(`/interviews/${interview.id}`), await b.get(`/interviews/${interview.id}/report`), await b.post(`/interviews/${interview.id}/abandon`)]) {
      expect(response.status).toBe(404);
    }
    expect((await submit(b, interview.questions[0], "x")).status).toBe(404);
    expect((await b.get("/submissions")).body.data.total).toBe(0);
    expect((await b.get("/interviews")).body.data.total).toBe(0);
    const own = (await a.get("/submissions")).body.data;
    expect(own.total).toBe(4);
    expect(JSON.stringify(own)).not.toMatch(NOTHING_PRIVATE);
    expect((await b.get("/interviews/not-a-uuid")).status).toBe(404);
    expect((await request(app).get(`/api/v1/interviews/${interview.id}`)).status).toBe(401);
    expect((await request(app).get("/api/v1/submissions")).status).toBe(401);
    expect((await request(app).post("/api/v1/interviews").set("cookie", `access_token=${b.session.accessToken}`).send({ mode: "ADAPTIVE" })).status).toBe(403);
    expect((await request(app).patch(`/api/v1/auth/users/${b.user.id}/role`).set("cookie", `access_token=${b.session.accessToken}; csrf_token=${b.csrf}`).set("x-csrf-token", b.csrf).send({ role: "ADMIN" })).status).toBe(403);
  });

  it("expires an overdue interview, then allows a new one that can be abandoned", async () => {
    const made = (await b.post("/interviews", { mode: "STRESS" })).body.data;
    const started = (await b.post(`/interviews/${made.id}/start`)).body.data;
    await prisma.interview.update({ where: { id: made.id }, data: { expiresAt: ago(5) } });
    expect((await submit(b, started.questions[0], "x")).body.error.code).toBe("INTERVIEW_EXPIRED");
    const expired = (await b.get(`/interviews/${made.id}`)).body.data;
    expect(expired.status).toBe("EXPIRED");
    expect(expired.questions.map((q: any) => q.status)).toEqual(["SKIPPED", "SKIPPED", "SKIPPED"]);
    expect((await b.post(`/interviews/${made.id}/resume`)).status).toBe(409);
    expect((await b.get(`/interviews/${made.id}/report`)).body.data.summary.status).toBe("EXPIRED");
    const next = (await b.post("/interviews", { mode: "ADAPTIVE" })).body.data;
    const abandoned = (await b.post(`/interviews/${next.id}/abandon`)).body.data;
    expect(abandoned.status).toBe("ABANDONED");
    expect(abandoned.questions.map((q: any) => q.status)).toEqual(["SKIPPED", "SKIPPED", "SKIPPED"]);
    expect(abandoned.questions.every((q: any) => q.finishedAt !== null)).toBe(true);
    expect((await b.get(`/interviews/${next.id}/report`)).status).toBe(409);
  }, 30_000);
});

describe("refresh sessions", () => {
  const refresh = (who: Client, token: string) => request(createApp(prisma, env)).post("/api/v1/auth/refresh")
    .set("cookie", `refresh_token=${token}; csrf_token=${who.csrf}`).set("x-csrf-token", who.csrf);

  it("rejects unknown and expired tokens", async () => {
    const who = await signIn();
    expect((await refresh(who, "unknown")).status).toBe(401);
    await prisma.refreshSession.update({ where: { id: who.session.session.id }, data: { expiresAt: ago(1) } });
    expect((await refresh(who, who.session.refreshToken)).status).toBe(401);
    expect((await who.get("/auth/me")).status).toBe(401);
  });

  it("lets only one of two concurrent refreshes rotate, and reuse ends the family", async () => {
    const who = await signIn();
    const both = await Promise.all([1, 2].map(() => refresh(who, who.session.refreshToken)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
    expect((await refresh(who, who.session.refreshToken)).body.error.code).toBe("REFRESH_TOKEN_REUSE_DETECTED");
    expect(await prisma.refreshSession.count({ where: { userId: who.user.id, revokedAt: null } })).toBe(0);
  });
});

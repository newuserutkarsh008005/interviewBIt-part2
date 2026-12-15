// Every new API domain over HTTP against a real local PostgreSQL, with each response checked against the specification.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { bySlug } from "./helpers/bank.js";
import { expectDocumented } from "./helpers/schema.js";

vi.mock("../src/modules/execution/onlinecompiler.provider.js", async (original) => {
  const { localProvider } = await import("./helpers/local-provider.js");
  return { ...(await original<object>()), OnlineCompilerProvider: class { run = localProvider.run; async verifySupportedLanguages() { return ["python"]; } } };
});
// No question carries company tags, so this run adds a fixture company to two of them.
const TAGGED = ["reverse-linked-list", "middle-of-the-linked-list"];
vi.mock("../src/modules/questions/bank.js", async (original) => {
  const bank = await original<typeof import("../src/modules/questions/bank.js")>();
  const tag = (records: any[]) => records.map((record) => TAGGED.includes(record.slug) ? { ...record, companies: ["fixture-co"] } : record);
  const activeQuestions = async () => tag(await bank.activeQuestions());
  return { ...bank, activeQuestions, findActive: async (slug: string) => (await activeQuestions()).find((record) => record.slug === slug) ?? null };
});

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("This suite writes a lot; TEST_DATABASE_URL must be a local database");
const env = loadEnvironment({
  NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "test-access", CSRF_SECRET: "test-csrf", COOKIE_SECURE: "false",
  EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_API_KEY: "unused", RATE_LIMIT_MAX_REQUESTS: "100000"
});
const prisma = createPrismaClient(url);
afterAll(() => prisma.$disconnect());

async function signIn() {
  const user = await prisma.user.create({ data: { authSubject: `api|${randomUUID()}`, email: "a@example.com" } });
  const session = await new AuthService(prisma, env).createSession(user, {});
  const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  /** `template` is the documented path; `path` is what is requested. The response is checked against it. */
  const call = async (method: "get" | "post" | "patch" | "delete", template: string, options: { path?: string; body?: object; status?: number } = {}) => {
    const test = request(createApp(prisma, env))[method](`/api/v1${options.path ?? template}`).set("cookie", cookie).set("x-csrf-token", csrf);
    const response = await (options.body ? test.send(options.body) : test);
    expect(response.status, `${method} ${options.path ?? template}: ${JSON.stringify(response.body)}`).toBe(options.status ?? 200);
    expectDocumented(method, template, response.status, response.body);
    return response.body.data;
  };
  return { user, call };
}
type Client = Awaited<ReturnType<typeof signIn>>;
let a: Client, b: Client;
beforeAll(async () => { a = await signIn(); b = await signIn(); });

const solve = (slug: string) => bySlug(slug).referenceSolution.python as string;
const wrong = (slug: string) => `def ${bySlug(slug).functionName}(*args):\n    return "wrong"`;

describe("new API", () => {
  it("serves system and public question endpoints", async () => {
    for (const path of ["/health", "/health/database", "/health/execution", "/languages", "/config", "/version", "/questions/topics", "/questions/subtopics", "/questions/patterns", "/questions/metadata", "/companies"]) await a.call("get", path);
    const meta = await a.call("get", "/questions/metadata");
    expect(meta).toMatchObject({ total: 20, companies: ["fixture-co"] });
    const [topic] = await a.call("get", "/questions/topics");
    expect(topic.count).toBe(20);
    const patterns = await a.call("get", "/questions/patterns", { path: `/questions/patterns?topic=${topic.slug}` });
    const filtered = await a.call("get", "/questions", { path: `/questions?pattern=${patterns[0].slug}&sort=rating&order=desc&limit=100` });
    expect(filtered).toHaveLength(patterns[0].count);
    expect(filtered.map((q: any) => q.rating)).toEqual(filtered.map((q: any) => q.rating).toSorted((x: number, y: number) => y - x));
    expect((await a.call("get", "/questions", { path: "/questions?page=2&limit=15" }))).toHaveLength(5);
    await a.call("get", "/questions", { path: "/questions?limit=500", status: 400 });
    await a.call("get", "/questions/{slug}", { path: "/questions/reverse-linked-list" });
    await a.call("get", "/questions/{slug}", { path: "/questions/3sum", status: 404 });
  });

  it("manages the profile and preferences", async () => {
    await a.call("get", "/auth/me");
    const [session] = await a.call("get", "/auth/sessions");
    await a.call("delete", "/auth/sessions/{sessionId}", { path: "/auth/sessions/not-a-uuid", status: 404 });
    await b.call("delete", "/auth/sessions/{sessionId}", { path: `/auth/sessions/${session.id}`, status: 404 });
    await a.call("get", "/users/me");
    expect((await a.call("patch", "/users/me", { body: { name: "Asha" } })).name).toBe("Asha");
    await a.call("patch", "/users/me", { body: { role: "ADMIN" }, status: 400 });
    expect((await a.call("get", "/users/me/preferences")).language).toBe("python");
    await a.call("patch", "/users/me/preferences", { body: { language: "javascript", weeklyGoal: 9 } });
    expect(await a.call("get", "/users/me/preferences")).toMatchObject({ language: "javascript", weeklyGoal: 9, theme: "system" });
    await a.call("patch", "/users/me/preferences", { body: { nonsense: 1 }, status: 400 });
    await a.call("get", "/auth/users/{id}", { path: `/auth/users/${b.user.id}`, status: 403 });
    const own = await a.call("get", "/auth/users/{id}", { path: `/auth/users/${a.user.id}` });
    expect(own).not.toHaveProperty("authSubject");
    await a.call("get", "/auth/users/{id}", { path: `/auth/users/${b.user.id}`, status: 403 });
  });

  it("starts every account with empty analytics", async () => {
    const c = await signIn();
    for (const path of ["/users/me/statistics", "/ratings/current", "/ratings/history", "/mastery", "/mastery/insights", "/analytics/topics", "/analytics/difficulty", "/analytics/progress", "/recommendations", "/practice/statistics", "/reports", "/interviews", "/submissions", "/practice/next"]) await c.call("get", path);
    expect(await c.call("get", "/analytics/dashboard")).toMatchObject({ questionsAttempted: 0, accuracy: null, streak: { current: 0 } });
  });

  it("runs a practice session without touching the rating", async () => {
    const session = await a.call("post", "/practice/sessions", { body: { difficulty: "EASY" }, status: 201 });
    const slug = session.recommendation.questions[0].slug;
    const send = (body: object, status = 200) => a.call("post", "/practice/submissions", { body: { questionSlug: slug, sessionId: session.id, language: "python", sourceCode: solve(slug), ...body }, status });

    const run = await send({ kind: "RUN" });
    expect(run).toMatchObject({ verdict: "ACCEPTED", totalTests: 2 });
    expect((await a.call("get", "/practice/statistics")).questionsSolved).toBe(0);
    const bad = await send({ kind: "SUBMIT", sourceCode: wrong(slug) });
    expect(bad).toMatchObject({ verdict: "WRONG_ANSWER", stderr: null });
    const good = await send({ kind: "SUBMIT", idempotencyKey: "once" });
    expect(good).toMatchObject({ verdict: "ACCEPTED", passedTests: 8, stdout: "Passed 8 of 8 tests" });
    expect((await send({ kind: "SUBMIT", idempotencyKey: "once" })).id).toBe(good.id);
    await send({ kind: "SUBMIT", idempotencyKey: "once", sourceCode: "different" }, 409);

    expect((await a.call("get", "/practice/sessions/{id}", { path: `/practice/sessions/${session.id}` })).submissions).toHaveLength(3);
    await a.call("get", "/practice/submissions/{id}", { path: `/practice/submissions/${good.id}` });
    expect((await a.call("get", "/practice/submissions", { path: `/practice/submissions?questionSlug=${slug}&kind=SUBMIT` })).total).toBe(2);
    expect(await a.call("get", "/practice/statistics")).toMatchObject({ runs: 1, officialSubmissions: 2, questionsSolved: 1, accuracy: 0.5 });
    expect((await a.call("get", "/questions/{slug}/attempts", { path: `/questions/${slug}/attempts` })).total).toBe(3);
    expect((await a.call("get", "/questions/{slug}/statistics", { path: `/questions/${slug}/statistics` })).submissions).toBeGreaterThanOrEqual(2);
    expect((await a.call("get", "/practice/next", { path: "/practice/next?limit=20" })).questions.map((q: any) => q.slug)).not.toContain(slug);
    expect((await a.call("get", "/practice/sessions")).total).toBe(1);

    for (const [method, template, path] of [["get", "/practice/sessions/{id}", `/practice/sessions/${session.id}`], ["post", "/practice/sessions/{id}/end", `/practice/sessions/${session.id}/end`], ["get", "/practice/submissions/{id}", `/practice/submissions/${good.id}`]] as const) {
      await b.call(method, template, { path, status: 404 });
    }
    expect((await a.call("post", "/practice/sessions/{id}/end", { path: `/practice/sessions/${session.id}/end` })).status).toBe("ENDED");
    await send({ kind: "RUN" }, 409);
    expect(await a.call("get", "/ratings/current")).toMatchObject({ rating: 1200, ratedQuestions: 0 });
  });

  it("serializes practice submission creation against ending the session", async () => {
    const session = await a.call("post", "/practice/sessions", { body: { difficulty: "EASY" }, status: 201 });
    const slug = session.recommendation.questions[0].slug;
    const before = await prisma.practiceSubmission.count({ where: { userId: a.user.id, sessionId: session.id } });

    let release!: () => void;
    let acquired!: () => void;
    const lockAcquired = new Promise<void>((resolve) => { acquired = resolve; });
    const lockReleased = new Promise<void>((resolve) => { release = resolve; });
    const lockHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PracticeSession" WHERE "id" = ${session.id}::uuid FOR UPDATE`;
      acquired();
      await lockReleased;
    });
    await lockAcquired;

    const ending = a.call("post", "/practice/sessions/{id}/end", {
      path: `/practice/sessions/${session.id}/end`
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    const submission = a.call("post", "/practice/submissions", {
      body: {
        questionSlug: slug, sessionId: session.id, kind: "RUN",
        language: "python", sourceCode: solve(slug), idempotencyKey: "end-race"
      },
      status: 409
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    release();

    await Promise.all([lockHolder, ending, submission]);
    expect(await prisma.practiceSubmission.count({ where: { userId: a.user.id, sessionId: session.id } })).toBe(before);
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: session.id } })).status).toBe("ENDED");
  }, 10_000);

  it("covers a company stress-free interview end to end, then reports on it", async () => {
    await a.call("post", "/interviews", { body: { mode: "COMPANY", companySlug: "nobody" }, status: 422 });
    let interview = await a.call("post", "/interviews", { body: { mode: "COMPANY", companySlug: "fixture-co", durationSec: 600 }, status: 201 });
    expect(interview.questions.map((q: any) => q.question.slug).sort()).toEqual([...TAGGED].sort());
    const path = (suffix: string) => ({ path: `/interviews/${interview.id}${suffix}` });
    await a.call("get", "/interviews/{id}/active-question", { ...path("/active-question"), status: 404 });
    await a.call("post", "/interviews/{id}/start", path("/start"));
    const active = await a.call("get", "/interviews/{id}/active-question", path("/active-question"));
    await a.call("post", "/interviews/{id}/pause", path("/pause"));
    await a.call("post", "/interviews/{id}/resume", path("/resume"));
    const slug = active.question.question.slug;
    const body = (sourceCode: string) => ({ interviewQuestionId: active.question.id, kind: "SUBMIT", language: "python", sourceCode });
    await a.call("post", "/submissions", { body: body(wrong(slug)) });
    const accepted = await a.call("post", "/submissions", { body: body(solve(slug)) });
    await a.call("get", "/submissions/{id}", { path: `/submissions/${accepted.id}` });
    await b.call("get", "/submissions/{id}", { path: `/submissions/${accepted.id}`, status: 404 });
    expect((await a.call("get", "/submissions", { path: `/submissions?interviewId=${interview.id}` })).total).toBe(2);
    await a.call("get", "/interviews/{id}", path(""));
    await a.call("get", "/interviews/{id}/stress", { ...path("/stress"), status: 409 });
    await a.call("post", "/interviews/{id}/next", path("/next"));
    interview = await a.call("post", "/interviews/{id}/complete", path("/complete"));

    const stress = await a.call("get", "/interviews/{id}/stress", path("/stress"));
    expect(stress.recoveryScore.score).toBe(100);
    const summary = await a.call("get", "/interviews/{id}/summary", path("/summary"));
    expect(summary.questions[0].selection).toMatchObject({ policy: "selection-v2" });
    const report = await a.call("get", "/interviews/{id}/report", path("/report"));
    expect(await a.call("get", "/reports/{interviewId}", { path: `/reports/${interview.id}` })).toEqual(report);
    expect(report.recommendations.length).toBeGreaterThan(0);
    expect((await a.call("get", "/reports")).items[0]).toMatchObject({ interviewId: interview.id, generated: true });
    expect((await a.call("get", "/interviews", { path: "/interviews?status=COMPLETED&mode=COMPANY" })).total).toBe(1);
    expect((await a.call("get", "/companies/{slug}/history", { path: "/companies/fixture-co/history" }))[0]).toMatchObject({ interviewId: interview.id, solved: 1 });
    for (const [template, suffix] of [["/interviews/{id}/summary", "/summary"], ["/interviews/{id}/stress", "/stress"], ["/interviews/{id}/report", "/report"], ["/interviews/{id}/active-question", "/active-question"]] as const) {
      await b.call("get", template, { ...path(suffix), status: 404 });
    }
    await b.call("get", "/reports/{interviewId}", { path: `/reports/${interview.id}`, status: 404 });
  }, 30_000);

  it("computes company readiness and analytics from those records", async () => {
    await a.call("get", "/companies/{slug}", { path: "/companies/fixture-co" });
    expect((await a.call("get", "/companies/{slug}/questions", { path: "/companies/fixture-co/questions" })).total).toBe(2);
    await a.call("get", "/companies/{slug}", { path: "/companies/nobody", status: 404 });
    const readiness = await a.call("get", "/companies/{slug}/readiness", { path: "/companies/fixture-co/readiness" });
    expect(readiness.total).toBe(2);
    expect(readiness.score).toBe(readiness.solved * 50);

    const dashboard = await a.call("get", "/analytics/dashboard");
    const statistics = await a.call("get", "/users/me/statistics");
    expect(dashboard.officialSubmissions).toBe(4);
    expect(dashboard.accuracy).toBe(0.5);
    expect(statistics.questionsSolved).toBe(dashboard.questionsSolved);
    const history = await a.call("get", "/ratings/history");
    expect(history.total).toBe(1);
    expect((await a.call("get", "/ratings/current")).rating).toBe(history.items[0].ratingAfter);
    expect((await a.call("get", "/mastery", { path: "/mastery?level=pattern" })).items).toHaveLength(1);
    const insights = await a.call("get", "/mastery/insights");
    expect(insights.weaknesses.length + insights.strengths.length + insights.revision.length).toBeGreaterThanOrEqual(0);
    const difficulty = await a.call("get", "/analytics/difficulty");
    expect(difficulty.reduce((sum: number, row: any) => sum + row.attempted, 0)).toBe(dashboard.questionsAttempted);
    expect((await a.call("get", "/analytics/progress")).days[0].submissions).toBe(4);
    expect((await b.call("get", "/analytics/dashboard")).officialSubmissions).toBe(0);
  });

  it("refuses anonymous callers on every signed-in route", async () => {
    const { operations } = await import("../src/modules/system/openapi.js");
    const app = createApp(prisma, env);
    for (const op of operations.filter((item) => item.auth)) {
      const test = request(app)[op.method](`/api/v1${op.path.replace(/\{slug\}/, "reverse-linked-list").replace(/\{\w+\}/g, randomUUID())}`);
      const response = await (op.csrf ? test.set("cookie", "csrf_token=x").set("x-csrf-token", "x") : test);
      expect(response.status, `${op.method} ${op.path}`).toBe(401);
    }
  }, 30_000);

  // The state Neon is in until the migration is applied. Runs last and puts the tables back.
  it("keeps working without the practice migration", async () => {
    const tables = ["PracticeSubmission", "PracticeSession", "UserPreference"];
    for (const table of tables) await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" RENAME TO "${table}_away"`);
    try {
      await a.call("get", "/analytics/dashboard");
      await a.call("get", "/users/me/statistics");
      await a.call("get", "/recommendations");
      await a.call("get", "/questions/{slug}/attempts", { path: "/questions/reverse-linked-list/attempts" });
      await a.call("get", "/questions/{slug}/statistics", { path: "/questions/reverse-linked-list/statistics" });
      await a.call("get", "/practice/sessions", { status: 503 });
      await a.call("get", "/users/me/preferences", { status: 503 });
      await a.call("post", "/practice/submissions", { body: { questionSlug: "reverse-linked-list", kind: "RUN", language: "python", sourceCode: "x" }, status: 503 });
    } finally {
      for (const table of tables) await prisma.$executeRawUnsafe(`ALTER TABLE "${table}_away" RENAME TO "${table}"`);
    }
  });
});

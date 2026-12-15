/*
 * The single description of the API. openapi.yaml, the /docs page and API_CATALOG.md are generated from it
 * (npm run docs), and the tests check that it lists every route and that real responses match its schemas.
 */
type Schema = Record<string, any>;

const str = (example = "string"): Schema => ({ type: "string", example });
const int = (example = 1): Schema => ({ type: "integer", example });
const num = (example = 0.5): Schema => ({ type: "number", example });
const bool = (example = true): Schema => ({ type: "boolean", example });
const uuid = (): Schema => ({ type: "string", format: "uuid", example: "8b1f6c1e-3d0a-4a54-9a43-2f0f0b6f6c11" });
const time = (): Schema => ({ type: "string", format: "date-time", example: "2026-01-15T10:30:00.000Z" });
const one = (...values: string[]): Schema => ({ type: "string", enum: values, example: values[0] });
const arr = (items: Schema): Schema => ({ type: "array", items });
const nil = (schema: Schema): Schema => schema.$ref ? { anyOf: [schema, { type: "null" }] } : { ...schema, type: [schema.type, "null"], ...(schema.enum && { enum: [...schema.enum, null] }) };
const any = (description?: string): Schema => ({ ...(description && { description }) });
const map = (values: Schema): Schema => ({ type: "object", additionalProperties: values });
const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
/** Every property is required unless its name ends in "?"; nothing else is allowed. */
function obj(shape: Record<string, Schema>): Schema {
  const properties: Record<string, Schema> = {};
  const required: string[] = [];
  for (const [key, value] of Object.entries(shape)) {
    const name = key.replace(/\?$/, "");
    properties[name] = value;
    if (!key.endsWith("?")) required.push(name);
  }
  return { type: "object", properties, ...(required.length && { required }), additionalProperties: false };
}
const paged = (item: Schema) => obj({ items: arr(item), page: int(), limit: int(20), total: int() });

const DIFFICULTY = ["EASY", "MEDIUM", "HARD"];
const LANGUAGE = ["python", "javascript", "c", "cpp", "java"];
const STORED_LANGUAGE = ["PYTHON", "JAVASCRIPT", "C", "CPP", "JAVA"];
const VERDICT = ["ACCEPTED", "WRONG_ANSWER", "COMPILATION_ERROR", "RUNTIME_ERROR", "TIME_LIMIT_EXCEEDED", "MEMORY_LIMIT_EXCEEDED", "INTERNAL_ERROR"];
const STATUS = ["CREATED", "ACTIVE", "PAUSED", "COMPLETED", "ABANDONED", "EXPIRED"];
const ITEM_STATUS = ["PENDING", "IN_PROGRESS", "SOLVED", "FAILED", "SKIPPED"];
const MODE = ["ADAPTIVE", "COMPANY", "STRESS"];
const slugName = obj({ slug: str("linked-list"), name: str("Linked List") });
const rate = nil(num(0.75));

const submissionShape = {
  id: uuid(), kind: one("SUBMIT", "RUN"), language: one(...STORED_LANGUAGE), sourceCode: str("def f(a):\n    return a"),
  status: one("COMPLETED", "PENDING", "RUNNING", "FAILED"), verdict: nil(one(...VERDICT)), passedTests: nil(int(8)), totalTests: nil(int(8)),
  runtimeMs: nil(int(12)), memoryKb: nil(int(9000)), createdAt: time(), evaluatedAt: nil(time()),
  stdout: nil(str("Passed 8 of 8 tests")), stderr: nil(str("")), compileOutput: nil(str("")),
  "tests?": arr(obj({ position: int(), verdict: str("Accepted"), "actual?": any("RUN only: the value your function returned") }))
};
const group = obj({ name: str("linked-list"), attempted: int(4), solved: int(3), submissions: int(6), accepted: int(3), solveRate: num(0.75) });
const streak = obj({ current: int(2), longest: int(5), activeDays: int(9), timezone: str("UTC") });
const recommendation = obj({
  policy: str("selection-v2"), targetRating: int(1200),
  questions: arr(obj({ slug: str("reverse-linked-list"), title: str("Reverse Linked List"), difficulty: str("Easy"), rating: int(1400), topic: slugName, reason: obj({ seenBefore: bool(false), targetsWeakArea: bool(false), ratingDistance: int(200) }) })),
  "focusAreas?": arr(obj({ level: str("topic"), name: str("linked-list"), evidence: str("1 of 3 attempted questions solved") }))
});
const measure = obj({ score: nil(int(50)), numerator: int(1), denominator: int(2), definition: str("How this number is computed") });
const change = obj({ createdAt: time(), ratingBefore: int(1200), ratingAfter: int(1212), delta: int(12), policyVersion: str("rating-v1.0"), reasons: map(any()), interviewId: uuid(), question: obj({ slug: str(), title: str(), difficulty: one(...DIFFICULTY) }) });
const user = obj({ id: uuid(), email: nil(str("a@example.com")), name: nil(str("Asha")), avatarUrl: nil(str("https://example.com/a.png")), role: one("CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER"), status: str("ACTIVE"), rating: int(1200), createdAt: time(), lastLoginAt: nil(time()) });
const preferences = obj({ language: one("python", "javascript"), theme: one("system", "light", "dark"), editorFontSize: int(14), defaultDurationSec: int(3600), weeklyGoal: int(5) });

export const schemas: Record<string, Schema> = {
  Error: obj({ error: obj({ code: str("INVALID_REQUEST"), message: str("Invalid request"), "details?": any("Validation issues"), "requestId?": str(), "interviewId?": uuid() }) }),
  User: user,
  Preferences: preferences,
  Question: obj({
    slug: str("reverse-linked-list"), title: str("Reverse Linked List"), difficulty: str("Easy"), rating: int(1400), rarity: any("Provisional rarity tag"),
    topic: slugName, subtopic: slugName, statement: str("Reverse the list."), constraints: arr(any()), signature: any("Parameter description"),
    starterCode: map(str()), "visibleTests?": arr(obj({ position: int(), "category?": str("NORMAL"), stdin: str("[[1,2,3]]") }))
  }),
  Submission: obj({ ...submissionShape, interviewQuestionId: uuid(), "source?": one("interview", "practice") }),
  PracticeSubmission: obj({ ...submissionShape, questionSlug: str("reverse-linked-list"), sessionId: nil(uuid()), "source?": one("interview", "practice") }),
  AnySubmission: obj({ ...submissionShape, "interviewQuestionId?": uuid(), "questionSlug?": str(), "sessionId?": nil(uuid()), source: one("interview", "practice") }),
  Interview: obj({
    id: uuid(), status: one(...STATUS), mode: one(...MODE), durationSec: nil(int(3600)), remainingSec: nil(int(3500)),
    createdAt: time(), startedAt: nil(time()), expiresAt: nil(time()), completedAt: nil(time()), abandonedAt: nil(time()), companySlug: nil(str("acme")),
    questions: arr(ref("InterviewQuestion"))
  }),
  InterviewQuestion: obj({
    id: uuid(), position: int(), status: one(...ITEM_STATUS), startedAt: nil(time()), finishedAt: nil(time()), attempts: int(0), timeSpentSec: int(0),
    finalVerdict: nil(str("ACCEPTED")), "question?": ref("Question"), "submissions?": arr(ref("Submission"))
  }),
  PracticeSession: obj({ id: uuid(), status: one("ACTIVE", "ENDED"), filters: map(str()), createdAt: time(), endedAt: nil(time()), "submissions?": arr(ref("PracticeSubmission")), "recommendation?": recommendation }),
  Report: obj({
    interviewId: uuid(), policyVersion: str("report-v1.0"), createdAt: time(),
    summary: obj({
      status: one("COMPLETED", "EXPIRED"), mode: one(...MODE), totals: obj({ questions: int(3), solved: int(1), failed: int(1), skipped: int(1) }),
      accuracy: num(0.33), attempts: int(3), submissions: int(3), timeSpentSec: int(900), verdicts: map(int()),
      topics: arr(obj({ topic: str("Linked List"), questions: int(3), solved: int(1), attempts: int(3), timeSpentSec: int(900) })),
      rating: obj({ before: nil(int(1200)), after: nil(int(1215)), delta: int(15) }),
      questions: arr(obj({ position: int(), slug: str(), title: str(), difficulty: one(...DIFFICULTY), status: one(...ITEM_STATUS), attempts: int(), timeSpentSec: int(), finalVerdict: nil(str("ACCEPTED")) }))
    }),
    timeDistribution: arr(obj({ position: int(), slug: str(), timeSpentSec: int(300), share: num(0.33) })),
    recommendations: arr(obj({ action: str("Retry Reverse Linked List"), evidence: str("Not solved after 2 official submission(s)") }))
  })
};

type Operation = {
  method: "get" | "post" | "patch" | "delete"; path: string; tag: string; summary: string; description?: string;
  auth?: boolean; csrf?: boolean; query?: Record<string, Schema>; body?: Schema; data?: Schema; status?: number;
  errors?: number[]; raw?: string; paginated?: boolean;
};

const pageParams = { page: int(1), limit: int(20) };
const questionFilters = { topic: str("linked-list"), subtopic: str("reverse-linked-list"), pattern: str("two-pointers"), company: str("acme"), difficulty: one(...DIFFICULTY) };
const source = { language: one(...LANGUAGE), sourceCode: str("def reverseList(values):\n    return values[::-1]") };
const listOf = (name: string) => paged(ref(name));
const get = (path: string, tag: string, summary: string, data: Schema, extra: Partial<Operation> = {}): Operation => ({ method: "get", path, tag, summary, data, ...extra });
const mine = (path: string, tag: string, summary: string, data: Schema, extra: Partial<Operation> = {}) => get(path, tag, summary, data, { auth: true, ...extra });
const write = (method: "post" | "patch" | "delete", path: string, tag: string, summary: string, data: Schema, extra: Partial<Operation> = {}): Operation => ({ method, path, tag, summary, data, auth: true, csrf: true, ...extra });
const health = obj({ status: str("ok") });

export const operations: Operation[] = [
  get("/health", "System", "API and database health", obj({ status: str("ok"), database: str("ok") }), { errors: [503] }),
  get("/health/database", "System", "Database health", health, { errors: [503] }),
  get("/health/execution", "System", "Execution provider health", obj({ status: one("reachable", "disabled", "unconfigured", "unavailable") }), { description: "Reads the provider's public compiler list, cached for five minutes. Uses no execution quota.", errors: [503] }),
  get("/languages", "System", "Supported languages", arr(obj({ id: one(...LANGUAGE), rawRun: bool(), questionJudging: bool() }))),
  get("/config", "System", "Public platform configuration", obj({ features: obj({ googleLogin: bool(), codeExecution: bool(), ai: bool(false) }), interview: map(any()), limits: map(any()) })),
  get("/version", "System", "API version", obj({ api: str("v1"), version: str("1.0.0") })),
  get("/openapi.json", "System", "This specification as JSON", any(), { raw: "application/json" }),
  get("/openapi.yaml", "System", "This specification as YAML", any(), { raw: "application/yaml" }),
  get("/docs", "System", "Readable endpoint list", any(), { raw: "text/html" }),

  get("/auth/csrf", "Authentication", "Issue a CSRF token", obj({ csrfToken: str("nonce.signature") }), { description: "Also sets the csrf_token cookie. Send the value in the x-csrf-token header on every POST, PATCH and DELETE." }),
  get("/auth/google", "Authentication", "Start Google sign-in", any(), { status: 302, raw: "text/html", errors: [503] }),
  get("/auth/google/callback", "Authentication", "Google sign-in callback", any(), { status: 302, raw: "text/html", query: { state: str(), code: str() }, description: "Sets the access_token and refresh_token cookies and redirects to the frontend.", errors: [400, 401] }),
  write("post", "/auth/refresh", "Authentication", "Rotate the refresh token", obj({ expiresIn: int(900) }), { auth: false, errors: [401, 403, 429, 503] }),
  write("post", "/auth/logout", "Authentication", "Sign out and revoke tokens", obj({ loggedOut: bool() }), { auth: false, errors: [403, 429] }),
  mine("/auth/me", "Authentication", "Current user", ref("User")),
  mine("/auth/users/me", "Authentication", "Current user (same as /auth/me)", ref("User")),
  mine("/auth/sessions", "Authentication", "Active sign-in sessions", arr(obj({ id: uuid(), familyId: str(), ipAddress: nil(str("203.0.113.5")), userAgent: nil(str("Mozilla/5.0")), createdAt: time(), expiresAt: time() }))),
  write("delete", "/auth/sessions/{sessionId}", "Authentication", "Revoke one session", obj({ revoked: bool() }), { errors: [404] }),
  write("post", "/auth/sessions/revoke-all", "Authentication", "Revoke every session", obj({ revokedAll: bool() })),
  write("patch", "/auth/users/{id}/role", "Authentication", "Change a user's role (ADMIN)", obj({ id: uuid(), role: str("ADMIN") }), { body: obj({ role: one("CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER") }), errors: [400, 403, 404] }),
  mine("/auth/users/{id}", "Authentication", "A user's profile (own, or any for ADMIN)", ref("User"), { errors: [403, 404] }),

  mine("/users/me", "Users", "Profile", ref("User")),
  write("patch", "/users/me", "Users", "Update profile", ref("User"), { description: "Google sign-in replaces name and avatar with the Google profile on the next login.", body: obj({ "name?": str("Asha"), "avatarUrl?": nil(str("https://example.com/a.png")) }), errors: [400] }),
  mine("/users/me/preferences", "Users", "Preferences", ref("Preferences"), { errors: [503] }),
  write("patch", "/users/me/preferences", "Users", "Update preferences", ref("Preferences"), { body: obj({ "language?": one("python", "javascript"), "theme?": one("system", "light", "dark"), "editorFontSize?": int(14), "defaultDurationSec?": int(3600), "weeklyGoal?": int(5) }), errors: [400, 503] }),
  mine("/users/me/statistics", "Users", "Account statistics", obj({ rating: int(1200), memberSince: time(), questionsAttempted: int(4), questionsSolved: int(3), officialSubmissions: int(6), accuracy: rate, interviews: map(int()), streak })),

  get("/questions", "Question bank", "List, search, filter and sort questions", arr(ref("Question")), { paginated: true, query: { ...questionFilters, search: str("linked"), sort: one("default", "title", "rating", "difficulty"), order: one("asc", "desc"), ...pageParams }, errors: [400] }),
  get("/questions/topics", "Question bank", "Topic hierarchy", arr(obj({ slug: str(), name: str(), count: int(20), subtopics: arr(obj({ slug: str(), name: str(), count: int() })), patterns: arr(obj({ slug: str(), name: str(), count: int() })) }))),
  get("/questions/subtopics", "Question bank", "Subtopics", arr(obj({ slug: str(), name: str(), count: int(), topic: str("linked-list") })), { query: { topic: str("linked-list") } }),
  get("/questions/patterns", "Question bank", "Patterns", arr(obj({ slug: str(), name: str(), count: int(), topic: str("linked-list") })), { query: { topic: str("linked-list") } }),
  get("/questions/metadata", "Question bank", "Counts and filter values", obj({ total: int(20), difficulties: map(int()), rating: nil(obj({ min: int(800), max: int(1800) })), topics: arr(obj({ slug: str(), name: str(), count: int() })), companies: arr(str()), languages: arr(str("python")), sortFields: arr(str("title")) })),
  get("/questions/{slug}", "Question bank", "Question details", ref("Question"), { errors: [404] }),
  mine("/questions/{slug}/statistics", "Question bank", "Submission counts for a question", obj({ slug: str(), submissions: int(10), verdicts: map(int()), acceptanceRate: rate, testCases: obj({ total: int(8), visible: int(2) }) }), { errors: [404] }),
  mine("/questions/{slug}/attempts", "Question bank", "Your submissions for a question", listOf("AnySubmission"), { query: pageParams }),

  write("post", "/execution/run", "Execution", "Run code without recording it", any("With questionSlug: verdict, counts and per-test results for the visible tests. Without it: the program's output."), { description: "Never stored, never counts towards anything.", body: obj({ ...source, "stdin?": str(""), "questionSlug?": str("reverse-linked-list") }), errors: [400, 404, 422, 429, 502, 503] }),
  mine("/execution/languages", "Execution", "Languages the provider offers", obj({ languages: arr(one(...LANGUAGE)) }), { errors: [502, 503] }),

  mine("/practice/next", "Practice", "Recommended next question", recommendation, { query: { ...questionFilters, limit: int(1) } }),
  write("post", "/practice/sessions", "Practice", "Start a practice session", ref("PracticeSession"), { status: 201, body: obj({ "topic?": str("linked-list"), "subtopic?": str(), "pattern?": str(), "company?": str(), "difficulty?": one(...DIFFICULTY) }), errors: [400, 503] }),
  mine("/practice/sessions", "Practice", "Practice history", listOf("PracticeSession"), { query: pageParams, errors: [503] }),
  mine("/practice/sessions/{id}", "Practice", "A practice session with its submissions", ref("PracticeSession"), { errors: [404, 503] }),
  write("post", "/practice/sessions/{id}/end", "Practice", "End a practice session", ref("PracticeSession"), { errors: [404, 503] }),
  write("post", "/practice/submissions", "Practice", "RUN or SUBMIT in practice", ref("PracticeSubmission"), { description: "RUN uses visible tests. SUBMIT uses all tests and reports counts only. Unrated. Send idempotencyKey (or an Idempotency-Key header) to make retries safe.", body: obj({ questionSlug: str("reverse-linked-list"), kind: one("RUN", "SUBMIT"), ...source, "sessionId?": uuid(), "idempotencyKey?": str("c1f0") }), errors: [400, 404, 409, 422, 429, 502, 503] }),
  mine("/practice/submissions", "Practice", "Practice submissions", listOf("PracticeSubmission"), { query: { ...pageParams, questionSlug: str(), sessionId: uuid(), kind: one("RUN", "SUBMIT") }, errors: [503] }),
  mine("/practice/submissions/{id}", "Practice", "Practice submission status and details", ref("PracticeSubmission"), { errors: [404, 503] }),
  mine("/practice/statistics", "Practice", "Practice statistics", obj({ runs: int(), officialSubmissions: int(), questionsAttempted: int(), questionsSolved: int(), accuracy: rate, streak })),

  write("post", "/interviews", "Interviews", "Create an interview", ref("Interview"), { status: 201, description: "ADAPTIVE aims at your rating and weak areas, COMPANY uses a company's stored questions, STRESS starts easiest with a shorter timer. Unseen questions come first.", body: obj({ mode: one(...MODE), "durationSec?": int(3600), "companySlug?": str("acme") }), errors: [400, 409, 422] }),
  mine("/interviews", "Interviews", "Interview history", listOf("Interview"), { query: { ...pageParams, mode: one(...MODE), status: one(...STATUS) }, errors: [400] }),
  mine("/interviews/{id}", "Interviews", "Interview details", ref("Interview"), { errors: [404] }),
  mine("/interviews/{id}/active-question", "Interviews", "The question being worked on", obj({ interviewId: uuid(), status: one("ACTIVE", "PAUSED"), remainingSec: nil(int(3000)), expiresAt: nil(time()), question: ref("InterviewQuestion") }), { errors: [404] }),
  ...(["start", "pause", "resume", "next", "complete", "abandon"] as const).map((action) =>
    write("post", `/interviews/{id}/${action}`, "Interviews", `${action[0]!.toUpperCase()}${action.slice(1)} ${action === "next" ? "question" : "interview"}`, ref("Interview"), { errors: [404, 409] })),
  mine("/interviews/{id}/summary", "Interviews", "Adaptive session summary", obj({ interviewId: uuid(), mode: one(...MODE), status: one(...STATUS), questions: arr(obj({ position: int(), question: nil(obj({ slug: str(), title: str(), difficulty: one(...DIFFICULTY) })), selection: obj({ policy: str("selection-v2"), ratingAtSelection: int(1400), candidateRating: nil(int(1200)), targetsWeakArea: nil(bool(false)), seenBefore: nil(bool(false)) }), status: one(...ITEM_STATUS), attempts: int(), timeSpentSec: int(), ratingDelta: nil(int(12)) })) }), { errors: [404] }),
  mine("/interviews/{id}/report", "Reports", "Report of a finished interview", ref("Report"), { errors: [404, 409] }),
  mine("/interviews/{id}/stress", "Reports", "Stress and time measures of a finished interview", obj({ interviewId: uuid(), mode: one(...MODE), status: one("COMPLETED", "EXPIRED"), policyVersion: str("stress-v1.0"), pressureScore: measure, recoveryScore: measure, clutchScore: measure, panicScore: measure, timeManagement: obj({ score: nil(int(67)), numerator: int(2), denominator: int(3), definition: str(), durationSec: nil(int(2700)), timeSpentSec: int(1200), timeUsedRatio: nil(num(0.44)), perQuestion: arr(obj({ position: int(), timeSpentSec: int(), attempts: int(), status: one(...ITEM_STATUS) })) }) }), { description: "Counts about submission timing. Not a psychological assessment or a cheating signal. Scores are null without evidence.", errors: [404, 409] }),

  write("post", "/submissions", "Submissions", "RUN or SUBMIT in an interview", ref("Submission"), { description: "For the current question of an ACTIVE interview. SUBMIT is graded on all tests and rates the question once. Send idempotencyKey to make retries safe.", body: obj({ interviewQuestionId: uuid(), kind: one("RUN", "SUBMIT"), ...source, "idempotencyKey?": str("c1f0") }), errors: [400, 404, 409, 422, 429, 502, 503] }),
  mine("/submissions", "Submissions", "Your interview submissions", listOf("Submission"), { query: { ...pageParams, interviewId: uuid(), interviewQuestionId: uuid(), kind: one("RUN", "SUBMIT") }, errors: [400] }),
  mine("/submissions/{id}", "Submissions", "Submission status and details", ref("Submission"), { errors: [404] }),

  mine("/reports", "Reports", "Finished interviews and their reports", paged(obj({ interviewId: uuid(), mode: one(...MODE), status: one("COMPLETED", "EXPIRED"), createdAt: time(), completedAt: nil(time()), generated: bool(), totals: nil(map(int())), accuracy: rate, ratingDelta: nil(int(12)) })), { query: pageParams }),
  mine("/reports/{interviewId}", "Reports", "Report detail", ref("Report"), { errors: [404, 409] }),

  mine("/ratings/current", "Rating and mastery", "Current rating", obj({ rating: int(1200), policyVersion: str("rating-v1.0"), ratedQuestions: int(), highest: int(1215), lowest: int(1200), lastChange: nil(change) })),
  mine("/ratings/history", "Rating and mastery", "Rating changes, newest first", paged(change), { query: pageParams }),
  mine("/mastery", "Rating and mastery", "Mastery by topic, subtopic or pattern", obj({ level: one("topic", "subtopic", "pattern"), items: arr(obj({ slug: str(), name: str(), attempts: int(), solved: int(), score: num(80), updatedAt: time() })) }), { query: { level: one("topic", "subtopic", "pattern") } }),
  mine("/mastery/insights", "Rating and mastery", "Strengths, weaknesses and revision areas", obj({ criteria: obj({ strengthFrom: num(0.8), weaknessBelow: num(0.6), minimumQuestions: int(2) }), strengths: arr(map(any())), weaknesses: arr(map(any())), revision: arr(map(any())) })),
  mine("/analytics/dashboard", "Analytics", "Dashboard summary", obj({ rating: int(1200), ratingProgression: arr(obj({ createdAt: time(), rating: int(), delta: int() })), questionsAttempted: int(), questionsSolved: int(), officialSubmissions: int(), accuracy: rate, streak, topics: arr(group), difficulties: arr(group), interviews: obj({ total: int(), recent: arr(obj({ id: uuid(), mode: one(...MODE), status: one(...STATUS), createdAt: time(), completedAt: nil(time()) })) }), recentSubmissions: arr(map(any())), weakAreas: arr(group) })),
  mine("/analytics/topics", "Analytics", "Performance by topic, subtopic and pattern", obj({ topics: arr(group), subtopics: arr(group), patterns: arr(group) })),
  mine("/analytics/difficulty", "Analytics", "Difficulty distribution", arr(obj({ difficulty: one(...DIFFICULTY), available: int(), attempted: int(), solved: int(), submissions: int(), accepted: int() }))),
  mine("/analytics/progress", "Analytics", "Activity and rating by day", obj({ timezone: str("UTC"), days: arr(obj({ date: str("2026-01-15"), submissions: int(), accepted: int(), rating: nil(int(1212)) })) }), { query: { days: int(30) } }),
  mine("/recommendations", "Adaptive", "Recommended questions and focus areas", recommendation),

  get("/companies", "Company preparation", "Companies with stored questions", arr(obj({ slug: str("acme"), questionCount: int() })), { description: "The question files currently carry no company tags, so this list is empty." }),
  get("/companies/{slug}", "Company preparation", "Company details and topic distribution", obj({ slug: str("acme"), questionCount: int(), difficulties: map(int()), topics: arr(obj({ slug: str(), name: str(), count: int() })) }), { errors: [404] }),
  get("/companies/{slug}/questions", "Company preparation", "Company question collection", listOf("Question"), { query: pageParams, errors: [404] }),
  mine("/companies/{slug}/readiness", "Company preparation", "Readiness, overall and by topic", obj({ slug: str("acme"), definition: str(), total: int(10), attempted: int(4), solved: int(3), score: int(30), topics: arr(obj({ topic: str(), total: int(), attempted: int(), solved: int(), score: int() })) }), { errors: [404] }),
  mine("/companies/{slug}/history", "Company preparation", "Past company interviews", arr(obj({ interviewId: uuid(), status: one(...STATUS), createdAt: time(), questions: int(3), solved: int(1) }))),

  write("post", "/ai/explain", "AI assistance", "Explain an error or concept", obj({ kind: str("hint"), explanation: str(), deterministicVerdict: bool(false) }), { csrf: true, body: obj({ kind: one("compiler", "runtime", "wrong-answer", "complexity", "concept", "hint"), "context?": str(), "question?": str() }), errors: [400, 429, 502, 503] }),
  write("post", "/ai/review", "AI assistance", "Review code", obj({ review: str(), verdictSource: str("deterministic-execution-only") }), { csrf: true, body: obj({ ...source, "statement?": str() }), errors: [400, 429, 502, 503] })
];

export function exampleOf(schema: Schema, seen = new Set<string>()): unknown {
  if (schema.$ref) {
    const name = schema.$ref.split("/").pop()!;
    return seen.has(name) ? {} : exampleOf(schemas[name]!, new Set([...seen, name]));
  }
  if (schema.anyOf) return exampleOf(schema.anyOf[0], seen);
  if (schema.example !== undefined) return schema.example;
  if (schema.type === "array") return [exampleOf(schema.items, seen)];
  if (schema.type === "object") return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([key, value]) => [key, exampleOf(value as Schema, seen)]));
  return {};
}

const ERROR_TEXT: Record<number, string> = { 400: "Invalid request", 401: "Not signed in", 403: "Forbidden or bad CSRF token", 404: "Not found", 409: "Conflicts with the current state", 422: "Cannot be processed", 429: "Rate limit reached", 502: "Upstream provider failed", 503: "Temporarily unavailable" };
const json = (schema: Schema, example?: unknown) => ({ "application/json": { schema, ...(example !== undefined && { example }) } });

function describe(op: Operation) {
  const names = [...op.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!);
  const parameters = [
    ...names.map((name) => ({ name, in: "path", required: true, schema: name === "slug" ? str("reverse-linked-list") : uuid() })),
    ...Object.entries(op.query ?? {}).map(([name, schema]) => ({ name, in: "query", required: false, schema })),
    ...(op.csrf ? [{ name: "x-csrf-token", in: "header", required: true, schema: str("nonce.signature") }] : [])
  ];
  const data = op.data ?? any();
  const envelope = op.paginated
    ? obj({ data, pagination: obj({ page: int(1), limit: int(20), total: int(20) }) })
    : obj({ data });
  const success = op.raw
    ? { description: op.status === 302 ? "Redirect" : "OK", ...(op.status !== 302 && { content: { [op.raw]: {} } }) }
    : { description: "OK", content: json(envelope, exampleOf(envelope)) };
  const errors = [...new Set([...(op.errors ?? []), ...(op.auth ? [401] : []), ...(op.csrf ? [403] : []), ...(op.raw ? [] : [429])])].sort();
  return {
    tags: [op.tag],
    summary: op.summary,
    description: op.description ?? op.summary,
    security: op.auth ? [{ accessCookie: [] }, { bearer: [] }] : [],
    ...(parameters.length && { parameters }),
    ...(op.body && { requestBody: { required: true, content: json(op.body, exampleOf(op.body)) } }),
    responses: {
      [op.status ?? 200]: success,
      ...Object.fromEntries(errors.map((code) => [code, { description: ERROR_TEXT[code] ?? "Error", content: json(ref("Error"), { error: { code: code === 401 ? "UNAUTHENTICATED" : "ERROR_CODE", message: ERROR_TEXT[code] } }) }]))
    }
  };
}

export const openApiDocument = {
  openapi: "3.1.0",
  info: { title: "InterviewBit API", version: "1.0.0", description: "Successful responses are {data}; errors are {error:{code,message}}. Sign in with Google; the session is carried in cookies (or a Bearer token). Timestamps are ISO 8601 UTC." },
  servers: [{ url: "/api/v1" }],
  paths: operations.reduce((paths, op) => {
    (paths[op.path] ??= {})[op.method] = describe(op);
    return paths;
  }, {} as Record<string, Record<string, any>>),
  components: {
    schemas,
    securitySchemes: { accessCookie: { type: "apiKey", in: "cookie", name: "access_token" }, bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } }
  }
};

/** Enough YAML for a JSON document: block structure, with scalars written as JSON, which YAML accepts. */
export function toYaml(value: unknown, indent = ""): string {
  const empty = (item: unknown) => !item || typeof item !== "object" || Object.keys(item).length === 0;
  if (empty(value)) return `${indent}${JSON.stringify(value)}\n`;
  const entries = Array.isArray(value) ? value.map((item) => ["-", item] as const) : Object.entries(value as object).filter(([, item]) => item !== undefined).map(([key, item]) => [`${JSON.stringify(key)}:`, item] as const);
  return entries.map(([label, item]) => empty(item) ? `${indent}${label} ${JSON.stringify(item)}\n` : `${indent}${label}\n${toYaml(item, `${indent}  `)}`).join("");
}

const escape = (text: string) => text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);

/** A static page: no scripts, so it works under the API's content security policy. */
export function docsPage(document: typeof openApiDocument) {
  const sections = [...new Set(operations.map((op) => op.tag))].map((tag) => `<h2>${tag}</h2>` + operations.filter((op) => op.tag === tag).map((op) => {
    const detail = document.paths[op.path]![op.method];
    return `<details><summary><code>${op.method.toUpperCase()} /api/v1${escape(op.path)}</code> ${escape(op.summary)}${op.auth ? " (signed in)" : ""}</summary><pre>${escape(JSON.stringify(detail, null, 2))}</pre></details>`;
  }).join("")).join("");
  return `<!doctype html><meta charset="utf-8"><title>InterviewBit API</title><h1>InterviewBit API</h1><p>${escape(document.info.description)} Full specification: <a href="openapi.json">openapi.json</a>, <a href="openapi.yaml">openapi.yaml</a>.</p>${sections}`;
}

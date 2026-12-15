import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { createAiRouter } from "../src/modules/ai/ai.routes.js";
import { createAnalyticsRouter } from "../src/modules/analytics/analytics.routes.js";
import { createAuthRouter } from "../src/modules/auth/auth.routes.js";
import { createCompanyRouter } from "../src/modules/companies/company.routes.js";
import { createExecutionRouter } from "../src/modules/execution/execution.routes.js";
import { createInterviewRouter } from "../src/modules/interviews/interview.routes.js";
import { createPracticeRouter } from "../src/modules/practice/practice.routes.js";
import { createQuestionRouter } from "../src/modules/questions/question.routes.js";
import { createReportRouter } from "../src/modules/reports/report.routes.js";
import { createSubmissionRouter } from "../src/modules/submissions/submission.routes.js";
import { openApiDocument, operations, toYaml } from "../src/modules/system/openapi.js";
import { createSystemRouter } from "../src/modules/system/system.routes.js";
import { createUserRouter } from "../src/modules/users/user.routes.js";

const prisma = { $queryRaw: async () => { throw new Error("postgres://user:hunter2@host"); } } as never;
const env = loadEnvironment({ NODE_ENV: "test", CSRF_SECRET: "c", JWT_ACCESS_SECRET: "j", RATE_LIMIT_MAX_REQUESTS: "2" });

const mounted: Array<[string, express.Router]> = [
  ["", createSystemRouter(prisma, env)], ["/auth", createAuthRouter(prisma, env)], ["/users", createUserRouter(prisma, env)],
  ["/execution", createExecutionRouter(prisma, env)], ["/questions", createQuestionRouter(env, prisma)], ["/companies", createCompanyRouter(prisma, env)],
  ["/practice", createPracticeRouter(prisma, env)], ["/ai", createAiRouter(prisma, env)], ["/interviews", createInterviewRouter(prisma, env)],
  ["/submissions", createSubmissionRouter(prisma, env)], ["/reports", createReportRouter(prisma, env)], ["", createAnalyticsRouter(prisma, env)]
];

describe("API specification", () => {
  it("lists exactly the routes the server has", () => {
    const served = mounted.flatMap(([prefix, router]) => (router as any).stack.filter((layer: any) => layer.route).flatMap((layer: any) =>
      Object.keys(layer.route.methods).map((method) => `${method} ${(prefix + layer.route.path).replace(/\/$/, "").replace(/:(\w+)/g, "{$1}")}`)));
    const documented = operations.map((op) => `${op.method} ${op.path}`);
    expect(served.sort()).toEqual(documented.sort());
  });

  it("is what docs/openapi.yaml contains", () => {
    expect(readFileSync(new URL("../docs/openapi.yaml", import.meta.url), "utf8")).toBe(toYaml(openApiDocument));
  });

  it("resolves every schema reference and gives every body an example", () => {
    const text = JSON.stringify(openApiDocument);
    for (const [, name] of text.matchAll(/#\/components\/schemas\/(\w+)/g)) expect(openApiDocument.components.schemas).toHaveProperty(name!);
    for (const operation of Object.values(openApiDocument.paths).flatMap((path) => Object.values(path))) {
      if (operation.requestBody) expect(operation.requestBody.content["application/json"].example).toBeDefined();
    }
  });
});

describe("public system endpoints", () => {
  const app = createApp(prisma, env);
  const get = (path: string) => request(app).get(`/api/v1${path}`);

  it("serves the specification and a script-free docs page", async () => {
    expect((await get("/openapi.json")).body.openapi).toBe("3.1.0");
    expect((await get("/openapi.yaml")).text).toContain('"openapi": "3.1.0"');
    const page = await get("/docs");
    expect(page.text).toContain("/api/v1/practice/submissions");
    expect(page.text).not.toContain("<script");
  });

  it("reports a database failure without details", async () => {
    const response = await get("/health");
    expect([response.status, response.body.data]).toEqual([503, { status: "degraded", database: "unavailable" }]);
    expect(response.text).not.toContain("hunter2");
    expect((await get("/health/execution")).body.data.status).toBe("disabled");
  });

  it("publishes configuration without secrets", async () => {
    const response = await get("/config");
    expect(response.body.data.features).toEqual({ googleLogin: false, codeExecution: false, ai: false });
    expect(response.text).not.toMatch(/SECRET|KEY|postgres/);
  });

  it("does not advertise unsupported or unconfigured providers as usable features", async () => {
    const configured = loadEnvironment({
      NODE_ENV: "test", CSRF_SECRET: "c", JWT_ACCESS_SECRET: "j",
      EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_API_KEY: "",
      AI_PROVIDER: "openai-compatible", AI_API_KEY: "configured-but-not-implemented"
    });
    const app = express().use("/api/v1", createSystemRouter(prisma, configured));
    const response = await request(app).get("/api/v1/config");
    expect(response.body.data.features).toMatchObject({ codeExecution: false, ai: false });
  });

  it("limits code execution and sign-in separately, but not reads", async () => {
    const limited = createApp(prisma, env);
    const run = () => request(limited).post("/api/v1/execution/run").send({});
    expect([(await run()).status, (await run()).status]).toEqual([401, 401]);
    const third = await run();
    expect([third.status, third.body.error.code]).toEqual([429, "RATE_LIMITED"]);
    expect((await request(limited).get("/api/v1/submissions")).status).toBe(401);
    for (let i = 0; i < 2; i++) await request(limited).post("/api/v1/auth/logout");
    expect((await request(limited).post("/api/v1/auth/refresh")).status).toBe(429);
  });
});

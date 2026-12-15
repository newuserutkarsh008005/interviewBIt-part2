// Checks the database-level guarantees against a real PostgreSQL.
// Runs only against TEST_DATABASE_URL, never the application database.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../src/generated/prisma/client.ts";

try {
  process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
const applicationUrl = process.env.APPLICATION_DATABASE_URL
  ?? (!process.env.TEST_DATABASE_URL || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ? process.env.DATABASE_URL : undefined);
if (url === applicationUrl || (!process.env.APPLICATION_DATABASE_URL && url === process.env.DIRECT_URL)) {
  throw new Error("TEST_DATABASE_URL must not point at the application database");
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
const run = randomUUID().slice(0, 8);
const ids = { user: "", topic: "", otherTopic: "", subtopic: "", pattern: "", otherPattern: "", question: "", interview: "", interviewQuestion: "" };

function questionData(patternId: string, slug: string) {
  return {
    slug,
    title: "Fixture",
    statement: "Fixture",
    constraints: "Fixture",
    difficulty: "EASY" as const,
    rating: 1000,
    topicId: ids.topic,
    subtopicId: ids.subtopic,
    patternId,
    functionName: "solve",
    signature: {},
    starterCode: {},
    expectedTimeComplexity: "O(n)",
    expectedSpaceComplexity: "O(1)",
    interviewerIntent: "Fixture",
    difficultyDimensions: {},
  };
}

beforeAll(async () => {
  ids.user = (await db.user.create({ data: { authSubject: `test|${run}` } })).id;
  ids.topic = (await db.topic.create({ data: { slug: `t-${run}`, name: "T" } })).id;
  ids.otherTopic = (await db.topic.create({ data: { slug: `o-${run}`, name: "O" } })).id;
  ids.subtopic = (await db.subtopic.create({ data: { slug: `s-${run}`, name: "S", topicId: ids.topic } })).id;
  ids.pattern = (await db.pattern.create({ data: { slug: `p-${run}`, name: "P", topicId: ids.topic } })).id;
  ids.otherPattern = (await db.pattern.create({ data: { slug: `x-${run}`, name: "X", topicId: ids.otherTopic } })).id;
  ids.question = (await db.question.create({ data: questionData(ids.pattern, `q-${run}`) })).id;
  ids.interview = (await db.interview.create({ data: { userId: ids.user } })).id;
  ids.interviewQuestion = (
    await db.interviewQuestion.create({
      data: { interviewId: ids.interview, questionId: ids.question, position: 1, selectionReason: {}, questionRatingAtSelection: 1000 },
    })
  ).id;
});

afterAll(async () => {
  // Children first: most foreign keys are RESTRICT.
  await db.userRatingHistory.deleteMany({ where: { userId: ids.user } });
  await db.codeSubmission.deleteMany({ where: { interviewQuestionId: ids.interviewQuestion } });
  await db.interviewQuestion.deleteMany({ where: { interview: { userId: ids.user } } });
  await db.interview.deleteMany({ where: { userId: ids.user } });
  await db.question.deleteMany({ where: { topicId: ids.topic } });
  await db.pattern.deleteMany({ where: { id: { in: [ids.pattern, ids.otherPattern] } } });
  await db.subtopic.deleteMany({ where: { id: ids.subtopic } });
  await db.topic.deleteMany({ where: { id: { in: [ids.topic, ids.otherTopic] } } });
  await db.user.deleteMany({ where: { id: ids.user } });
  await db.$disconnect();
});

describe("schema guarantees", () => {
  it("rejects a pattern that belongs to another topic", async () => {
    await expect(db.question.create({ data: questionData(ids.otherPattern, `bad-${run}`) })).rejects.toMatchObject({ code: "P2003" });
  });

  it("allows historical open interviews at the database layer", async () => {
    // The partial unique index was intentionally removed during production reconciliation.
    // The API serializes new interview creation per user with a transaction-scoped advisory lock.
    const secondOpen = await db.interview.create({ data: { userId: ids.user } });
    expect(secondOpen.status).toBe("CREATED");
    const finished = await db.interview.create({ data: { userId: ids.user, status: "COMPLETED" } });
    expect(finished.status).toBe("COMPLETED");
  });

  it("rejects a non-positive rating", async () => {
    await expect(db.user.update({ where: { id: ids.user }, data: { rating: 0 } })).rejects.toThrow(/User_rating_positive/);
  });

  it("rejects a repeated idempotency key", async () => {
    const data = { interviewQuestionId: ids.interviewQuestion, kind: "SUBMIT" as const, idempotencyKey: "k1", language: "PYTHON" as const, sourceCode: "pass" };
    await db.codeSubmission.create({ data });
    await expect(db.codeSubmission.create({ data })).rejects.toMatchObject({ code: "P2002" });
  });

  it("rejects a rating delta that does not add up", async () => {
    await expect(
      db.userRatingHistory.create({
        data: { userId: ids.user, interviewQuestionId: ids.interviewQuestion, ratingBefore: 1200, ratingAfter: 1210, delta: 5, policyVersion: "test", reasons: {} },
      }),
    ).rejects.toThrow(/UserRatingHistory_delta_consistent/);
  });

  it("applies a rating once when two requests race, and rolls back the loser", async () => {
    const apply = () =>
      db.$transaction(
        async (tx) => {
          const { rating } = await tx.user.update({ where: { id: ids.user }, data: { rating: { increment: 10 } } });
          await tx.userRatingHistory.create({
            data: { userId: ids.user, interviewQuestionId: ids.interviewQuestion, ratingBefore: rating - 10, ratingAfter: rating, delta: 10, policyVersion: "test", reasons: {} },
          });
        },
        { maxWait: 20_000, timeout: 20_000 },
      );
    const results = await Promise.allSettled([apply(), apply()]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await db.user.findUniqueOrThrow({ where: { id: ids.user } })).rating).toBe(1210);
    expect(await db.userRatingHistory.count({ where: { userId: ids.user } })).toBe(1);
  });
});

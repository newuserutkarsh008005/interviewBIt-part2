import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";

const querySchema = z.object({
  topic: z.string().optional(),
  subtopic: z.string().optional(),
  pattern: z.string().optional(),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const questionInclude = {
  topic: true,
  Subtopic: true,
  Pattern: true,
  testCases: {
    where: { isHidden: false },
    orderBy: { position: "asc" as const }
  }
} as const;

function parseConstraints(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return [value];
    }
  }
  return [];
}

function candidateQuestion(question: any, detail = false) {
  const safe = {
    slug: question.slug,
    title: question.title,
    difficulty: question.difficulty,
    rating: question.rating,
    rarity: question.rarity,
    topic: { slug: question.topic.slug, name: question.topic.name },
    subtopic: { slug: question.Subtopic.slug, name: question.Subtopic.name },
    pattern: { slug: question.Pattern.slug, name: question.Pattern.name },
    subPattern: question.subPattern,
    statement: question.statement,
    constraints: parseConstraints(question.constraints),
    signature: question.signature,
    starterCode: question.starterCode,
    expectedTimeComplexity: question.expectedTimeComplexity,
    expectedSpaceComplexity: question.expectedSpaceComplexity,
    concepts: question.concepts,
    prerequisites: question.prerequisites,
    edgeCaseConcepts: question.edgeCaseConcepts,
    resources: question.resources,
    ...(detail ? {
      visibleTests: question.testCases.filter((test: any) => test.isHidden === false).map((test: any) => ({
        position: test.position,
        category: test.category,
        stdin: test.args
      }))
    } : {
      testCases: question.testCases.filter((test: any) => test.isHidden === false).map((test: any) => ({
        position: test.position,
        category: test.category,
        stdin: test.args
      }))
    })
  };
  return safe;
}

export function createQuestionRouter(prisma: PrismaClient, _env: Environment) {
  const router = Router();

  router.get("/taxonomy", async (_req, res) => {
    const rows = await prisma.question.findMany({
      where: { status: "PUBLISHED" },
      select: { topic: true, Subtopic: true, Pattern: true }
    });

    const topics = new Map<string, {
      slug: string;
      name: string;
      subtopics: Map<string, { slug: string; name: string }>;
      patterns: Map<string, { slug: string; name: string }>;
    }>();

    for (const row of rows) {
      const topic = topics.get(row.topic.slug) ?? {
        slug: row.topic.slug,
        name: row.topic.name,
        subtopics: new Map(),
        patterns: new Map()
      };
      topic.subtopics.set(row.Subtopic.slug, { slug: row.Subtopic.slug, name: row.Subtopic.name });
      topic.patterns.set(row.Pattern.slug, { slug: row.Pattern.slug, name: row.Pattern.name });
      topics.set(topic.slug, topic);
    }

    res.json({
      data: [...topics.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((topic) => ({
          slug: topic.slug,
          name: topic.name,
          subtopics: [...topic.subtopics.values()].sort((a, b) => a.name.localeCompare(b.name)),
          patterns: [...topic.patterns.values()].sort((a, b) => a.name.localeCompare(b.name))
        }))
    });
  });

  router.get("/", async (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_QUERY", message: "Invalid question filters", details: parsed.error.issues } });
      return;
    }

    const { topic, subtopic, pattern, difficulty, search, page, limit } = parsed.data;
    const where = {
      status: "PUBLISHED" as const,
      ...(difficulty ? { difficulty } : {}),
      ...(topic ? { topic: { slug: topic } } : {}),
      ...(subtopic ? { Subtopic: { slug: subtopic } } : {}),
      ...(pattern ? { Pattern: { slug: pattern } } : {}),
      ...(search ? {
        OR: [
          { title: { contains: search, mode: "insensitive" as const } },
          { statement: { contains: search, mode: "insensitive" as const } }
        ]
      } : {})
    };

    const [questions, total] = await Promise.all([
      prisma.question.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ rating: "asc" }, { slug: "asc" }],
        include: questionInclude
      }),
      prisma.question.count({ where })
    ]);

    res.json({
      data: questions.map((question) => candidateQuestion(question)),
      pagination: { page, limit, total }
    });
  });

  router.get("/:slug", async (req, res) => {
    const question = await prisma.question.findFirst({
      where: { slug: req.params.slug, status: "PUBLISHED" },
      include: questionInclude
    });
    if (!question) {
      res.status(404).json({ error: { code: "QUESTION_NOT_FOUND", message: "Question not found" } });
      return;
    }
    res.json({ data: candidateQuestion(question, true) });
  });

  return router;
}

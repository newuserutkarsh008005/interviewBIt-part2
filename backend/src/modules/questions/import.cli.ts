import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { loadEnvironment } from "../../config/environment.js";
import { createPrismaClient } from "../../config/database.js";
import { validateQuestionBankFiles } from "./question-bank.js";

const directory = path.resolve(process.cwd(), "../question");

function enumDifficulty(value: string) {
  return value.toUpperCase() as "EASY" | "MEDIUM" | "HARD";
}
function enumRarity(value: string) {
  return (value ?? "COMMON").toUpperCase() as "COMMON" | "UNCOMMON" | "RARE";
}
function testCategory(value?: string) {
  return (value ?? "NORMAL").toUpperCase() as "NORMAL" | "EDGE" | "BOUNDARY" | "CORNER" | "STRESS" | "RANDOM";
}

async function main() {
  const files = (await fs.readdir(directory))
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map(async (file) => ({ file, content: await fs.readFile(path.join(directory, file), "utf8") }));
  const sourceFiles = await Promise.all(files);
  const { records, errors } = validateQuestionBankFiles(sourceFiles);

  if (errors.length) {
    console.error(\`Question bank validation failed with \${errors.length} issue(s):\`);
    for (const error of errors) console.error(\`- \${error}\`);
    process.exitCode = 1;
    return;
  }

  const counts = {
    total: records.length,
    published: records.filter((record) => ["ACTIVE", "PUBLISHED"].includes(record.status.toUpperCase())).length,
    draft: records.filter((record) => !["ACTIVE", "PUBLISHED"].includes(record.status.toUpperCase())).length,
    testCases: records.reduce((sum, record) => sum + record.testCases.length, 0)
  };
  console.log("Question bank validation passed.");
  console.log(JSON.stringify({ files: sourceFiles.length, ...counts }, null, 2));

  if (!process.argv.includes("--apply")) {
    console.log("Dry run only. No database connection or writes were made. Re-run with --apply to import.");
    return;
  }

  const env = loadEnvironment();
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    await prisma.$transaction(async (tx) => {
      for (const record of records) {
        const topic = await tx.topic.upsert({
          where: { slug: record.topic.slug },
          update: { name: record.topic.name },
          create: { id: randomUUID(), slug: record.topic.slug, name: record.topic.name }
        });

        const subtopic = await tx.subtopic.upsert({
          where: { slug: record.subtopic.slug },
          update: { name: record.subtopic.name, topicId: topic.id },
          create: { id: randomUUID(), topicId: topic.id, slug: record.subtopic.slug, name: record.subtopic.name }
        });

        const pattern = await tx.pattern.upsert({
          where: { slug: record.pattern.slug },
          update: { name: record.pattern.name, topicId: topic.id },
          create: { id: randomUUID(), topicId: topic.id, slug: record.pattern.slug, name: record.pattern.name }
        });

        const questionData = {
          slug: record.slug,
          title: record.title,
          statement: record.statement,
          constraints: JSON.stringify(record.constraints),
          difficulty: enumDifficulty(record.difficulty),
          rating: record.rating,
          rarity: enumRarity(record.rarity),
          adaptiveWeight: record.adaptiveWeight ?? 1,
          status: ["ACTIVE", "PUBLISHED"].includes(record.status.toUpperCase()) ? "PUBLISHED" as const : "DRAFT" as const,
          topicId: topic.id,
          subtopicId: subtopic.id,
          patternId: pattern.id,
          sourceUrl: typeof record.sourceUrl === "string" ? record.sourceUrl : null,
          functionName: record.functionName,
          signature: record.signature as object,
          starterCode: record.starterCode as object,
          referenceSolution: (record.referenceSolution ?? undefined) as object | undefined,
          expectedTimeComplexity: record.expectedTimeComplexity,
          expectedSpaceComplexity: record.expectedSpaceComplexity,
          acceptableApproaches: (Array.isArray(record.acceptableApproaches) ? record.acceptableApproaches : []).map((item: any) => String(item?.name ?? item)),
          concepts: (record.concepts ?? []) as string[],
          prerequisites: (record.prerequisites ?? []) as string[],
          commonMistakes: (record.commonMistakes ?? []) as string[],
          edgeCaseConcepts: (record.edgeCaseConcepts ?? []) as string[],
          interviewerIntent: String(record.interviewerIntent ?? ""),
          skillsEvaluated: (record.skillsEvaluated ?? []) as string[],
          failureModes: (record.failureModes ?? []) as string[],
          difficultyDimensions: (record.difficultyDimensions ?? {}) as object,
          subPattern: (record.subPattern ?? undefined) as object | undefined,
          resources: (record.resources ?? undefined) as object | undefined
        };

        const question = await tx.question.upsert({
          where: { slug: record.slug },
          update: questionData,
          create: { id: randomUUID(), ...questionData }
        });

        await tx.questionTestCase.deleteMany({ where: { questionId: question.id } });
        await tx.questionTestCase.createMany({
          data: record.testCases.map((test) => ({
            id: randomUUID(),
            questionId: question.id,
            position: test.position,
            category: testCategory(test.category),
            // Only an explicit false is public. HIDDEN category always remains private.
            isHidden: test.isHidden !== false || test.category?.toUpperCase() === "HIDDEN",
            args: (Object.hasOwn(test, "args") ? test.args : Object.hasOwn(test, "stdin") ? test.stdin : test.input) as any,
            expected: (Object.hasOwn(test, "expected") ? test.expected : test.expectedOutput) as any
          }))
        });
      }
    }, { timeout: 120_000 });
    console.log(\`Imported/synchronized \${records.length} questions in one transaction.\`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Question import failed");
  process.exitCode = 1;
});

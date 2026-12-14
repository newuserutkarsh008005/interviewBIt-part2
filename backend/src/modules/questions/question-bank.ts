import { z } from "zod";

const taxonomyItem = z.object({
  slug: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(160)
});

const testCaseSchema = z.object({
  position: z.number().int().positive(),
  category: z.enum(["NORMAL", "EDGE", "BOUNDARY", "CORNER", "STRESS", "RANDOM"]).optional(),
  isHidden: z.boolean().optional(),
  args: z.unknown().optional(),
  stdin: z.unknown().optional(),
  input: z.unknown().optional(),
  expected: z.unknown().optional(),
  expectedOutput: z.unknown().optional()
}).passthrough().superRefine((test, context) => {
  if (!("expected" in test) && !("expectedOutput" in test)) {
    context.addIssue({ code: "custom", message: "expected or expectedOutput is required" });
  }
  if (!("args" in test) && !("stdin" in test) && !("input" in test)) {
    context.addIssue({ code: "custom", message: "args, stdin, or input is required" });
  }
});

const questionSchema = z.object({
  slug: z.string().trim().min(1).max(180),
  title: z.string().trim().min(1).max(240),
  statement: z.string().trim().min(1),
  constraints: z.array(z.string()).min(1),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
  rating: z.number().int().min(0).max(5000),
  rarity: z.enum(["COMMON", "UNCOMMON", "RARE"]).optional(),
  adaptiveWeight: z.number().positive().optional(),
  status: z.string().min(1),
  topic: taxonomyItem,
  subtopic: taxonomyItem,
  pattern: taxonomyItem,
  functionName: z.string().trim().min(1),
  signature: z.record(z.string(), z.unknown()),
  starterCode: z.record(z.string(), z.string()).refine((value) => Object.keys(value).length > 0),
  testCases: z.array(testCaseSchema).min(1),
  expectedTimeComplexity: z.string().min(1),
  expectedSpaceComplexity: z.string().min(1)
}).passthrough().superRefine((question, context) => {
  const positions = question.testCases.map((test) => test.position);
  if (new Set(positions).size !== positions.length) {
    context.addIssue({ code: "custom", message: "test case positions must be unique" });
  }
});

export type QuestionBankRecord = z.infer<typeof questionSchema> & Record<string, unknown>;

export function validateQuestionBankFiles(files: Array<{ file: string; content: string }>) {
  const records: QuestionBankRecord[] = [];
  const errors: string[] = [];

  for (const item of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(item.content);
    } catch (error) {
      errors.push(`${item.file}: invalid JSON (${error instanceof Error ? error.message : "parse error"})`);
      continue;
    }
    if (!Array.isArray(parsed)) {
      errors.push(`${item.file}: root must be an array`);
      continue;
    }
    parsed.forEach((raw, index) => {
      const result = questionSchema.safeParse(raw);
      if (!result.success) {
        for (const issue of result.error.issues) {
          errors.push(`${item.file}[${index}] ${issue.path.join(".") || "record"}: ${issue.message}`);
        }
      } else {
        records.push(result.data as QuestionBankRecord);
      }
    });
  }

  const slugCounts = new Map<string, number>();
  for (const record of records) slugCounts.set(record.slug, (slugCounts.get(record.slug) ?? 0) + 1);

  const normalized: QuestionBankRecord[] = records.map((record) => ({
    ...record,
    // Question slugs are globally unique in PostgreSQL. Preserve source slugs
    // when unique; namespace only collisions so source files remain readable.
    slug: (slugCounts.get(record.slug) ?? 0) > 1 ? `${record.topic.slug}-${record.slug}` : record.slug
  }));

  const normalizedSlugs = normalized.map((record) => record.slug);
  const duplicates = normalizedSlugs.filter((slug, index) => normalizedSlugs.indexOf(slug) !== index);
  for (const slug of [...new Set(duplicates)]) errors.push(`duplicate question slug after topic namespacing: ${slug}`);

  const patternCounts = new Map<string, Set<string>>();
  for (const record of records) {
    const topics = patternCounts.get(record.pattern.slug) ?? new Set<string>();
    topics.add(record.topic.slug);
    patternCounts.set(record.pattern.slug, topics);
  }

  const patternSlug = (record: QuestionBankRecord) => {
    const owners = patternCounts.get(record.pattern.slug);
    return owners && owners.size > 1
      ? `${record.topic.slug}-${record.pattern.slug}`
      : record.pattern.slug;
  };

  // Many questions may share one pattern; only distinct (topic, pattern) pairs can collide.
  const distinctPatterns = new Map(
    normalized.map((record) => [JSON.stringify([record.topic.slug, record.pattern.slug]), patternSlug(record)])
  );
  const normalizedPatternSlugs = [...distinctPatterns.values()];
  const duplicatePatterns = normalizedPatternSlugs.filter((slug, index) => normalizedPatternSlugs.indexOf(slug) !== index);
  for (const slug of [...new Set(duplicatePatterns)]) errors.push(`duplicate pattern slug after topic namespacing: ${slug}`);

  return {
    records: normalized.map((record): QuestionBankRecord => ({ ...record, pattern: { ...record.pattern, slug: patternSlug(record) } })),
    errors
  };
}

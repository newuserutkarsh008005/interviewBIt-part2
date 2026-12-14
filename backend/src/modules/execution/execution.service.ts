import { OnlineCompilerProvider } from "./onlinecompiler.provider.js";
import type { ExecutionResult, ExecutionVerdict, SupportedLanguage, TestCase } from "./types.js";

function normalizeOutput(output: string | null | undefined): string {
  return (output ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trimEnd();
}

function normalizeRunVerdict(result: {
  status: string;
  exit_code?: number;
  error?: string;
  output?: string;
}): ExecutionVerdict {
  const exitCode = result.exit_code;
  const errorText = String(result.error ?? "").toLowerCase();
  if (exitCode === 124) return "Time Limit Exceeded";
  if (exitCode === 137) return "Memory Limit Exceeded";
  if (exitCode === 153) return "Runtime Error";
  if (/syntax|compile|compilation|cannot find symbol|undefined reference|gcc|g\+\+|javac|java: .*error/i.test(errorText)) {
    return "Compilation Error";
  }
  if (result.status === "success" && exitCode === 0) return "Accepted";
  if (typeof exitCode === "number" && exitCode !== 0) return "Runtime Error";
  if (result.status === "error") return "Runtime Error";
  return "Internal Error";
}

export class ExecutionService {
  constructor(private provider: OnlineCompilerProvider) {}

  async runVisible(options: { language: SupportedLanguage; sourceCode: string; stdin: string }) {
    const raw = await this.provider.run(options);
    const verdict = normalizeRunVerdict(raw);
    return [{
      verdict,
      stdout: raw.output ?? "",
      stderr: raw.error ?? "",
      exception: raw.error || null,
      executionTime: raw.time ? Math.round(Number(raw.time) * 1000) : null,
      memoryUsed: raw.memory ? Number(raw.memory) : null,
      passed: verdict === "Accepted",
      providerStatus: "success" as const,
      limitRemaining: null
    } satisfies ExecutionResult];
  }

  async evaluateHidden(options: { language: SupportedLanguage; sourceCode: string; testCases: TestCase[] }) {
    if (options.testCases.length === 0) {
      return { verdict: "Internal Error" as ExecutionVerdict, passed: 0, total: 0, results: [] as ExecutionResult[] };
    }

    const judged = await this.provider.runTests({
      language: options.language,
      sourceCode: options.sourceCode,
      tests: options.testCases.map((test) => ({
        input: test.stdin,
        expectedOutput: test.expectedOutput,
        hidden: test.hidden
      }))
    });

    const results = judged.tests.map((test) => {
      const verdict: ExecutionVerdict = test.verdict === "accepted"
        ? "Accepted"
        : test.verdict === "wrong_answer" ? "Wrong Answer"
        : test.verdict === "compilation_error" ? "Compilation Error"
        : test.verdict === "runtime_error" ? "Runtime Error"
        : test.verdict === "time_limit_exceeded" ? "Time Limit Exceeded"
        : test.verdict === "memory_limit_exceeded" ? "Memory Limit Exceeded"
        : test.verdict === "output_limit_exceeded" ? "Runtime Error"
        : test.verdict === "internal_error" ? "Internal Error"
        : "Internal Error";
      return {
        verdict,
        stdout: test.output ?? "",
        stderr: test.error ?? "",
        exception: test.error ?? judged.compile_error,
        executionTime: test.time ? Math.round(Number(test.time) * 1000) : null,
        memoryUsed: test.memory ? Number(test.memory) : null,
        passed: verdict === "Accepted",
        providerStatus: "success" as const,
        limitRemaining: null
      } satisfies ExecutionResult;
    });

    // Never report Accepted for an incomplete, skipped, or malformed provider result.
    const completeResult = judged.total === options.testCases.length &&
      judged.tests.length === options.testCases.length &&
      judged.verdict !== "incomplete";
    const passed = results.filter((result) => result.passed).length;
    const firstFailure = results.find((result) => !result.passed)?.verdict;
    const overall: ExecutionVerdict = !completeResult
      ? "Internal Error"
      : judged.verdict === "accepted" && passed === options.testCases.length
        ? "Accepted"
        : firstFailure ?? "Internal Error";

    return { verdict: overall, passed, total: options.testCases.length, results };
  }
}

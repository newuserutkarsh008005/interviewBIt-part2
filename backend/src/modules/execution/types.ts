export type SupportedLanguage = "c" | "cpp" | "java" | "python" | "javascript";

export type ExecutionVerdict =
  | "Accepted"
  | "Wrong Answer"
  | "Compilation Error"
  | "Runtime Error"
  | "Time Limit Exceeded"
  | "Memory Limit Exceeded"
  | "Internal Error"
  | "Provider Error";

export type OnlineCompilerVerdict =
  | "accepted"
  | "wrong_answer"
  | "compilation_error"
  | "runtime_error"
  | "time_limit_exceeded"
  | "memory_limit_exceeded"
  | "internal_error"
  | "output_limit_exceeded"
  | "incomplete"
  | "skipped";

export type OnlineCompilerRunResult = {
  status: "success" | "error" | string;
  output?: string;
  error?: string;
  exit_code?: number;
  signal?: number | null;
  truncated?: boolean;
  time?: string;
  total?: string;
  memory?: string;
  time_limit?: number;
  memory_limit?: number;
};

export type OnlineCompilerTestResult = {
  verdict: OnlineCompilerVerdict;
  hidden: boolean;
  output?: string;
  error?: string;
  exit_code?: number;
  signal?: number | null;
  time?: string;
  memory?: string;
  truncated?: boolean;
};

export type OnlineCompilerTestsResult = {
  verdict: OnlineCompilerVerdict;
  score: number;
  passed: number;
  total: number;
  compile_error: string | null;
  tests: OnlineCompilerTestResult[];
  submission?: string;
};

export type ExecutionResult = {
  verdict: ExecutionVerdict;
  stdout: string;
  stderr: string;
  compileOutput?: string;
  exception?: string | null;
  timeMs?: number | null;
  memoryKb?: number | null;
  executionTime?: number | null;
  memoryUsed?: number | null;
  passed?: boolean;
  providerStatus?: "success" | "failed";
  limitRemaining?: number | null;
};

export type TestCase = {
  position: number;
  stdin: string;
  expectedOutput: string;
  hidden: boolean;
};

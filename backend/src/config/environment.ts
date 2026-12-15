import { z } from "zod";
import { randomBytes } from "node:crypto";

const optionalUrl = z.string().url().optional().or(z.literal(""));
const optionalSecret = z.string().optional().or(z.literal(""));

export const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_BASE_URL: z.string().url().default("http://localhost:4000/api/v1"),
  FRONTEND_URL: z.string().url().default("http://localhost:5173"),
  BACKEND_URL: z.string().url().default("http://localhost:4000"),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  DATABASE_URL: z.string().optional().or(z.literal("")),
  DIRECT_URL: z.string().optional().or(z.literal("")),

  GOOGLE_CLIENT_ID: optionalSecret,
  GOOGLE_CLIENT_SECRET: optionalSecret,
  GOOGLE_CALLBACK_URL: optionalUrl,
  GOOGLE_SCOPES: z.string().default("openid,email,profile"),
  GOOGLE_OIDC_CLOCK_SKEW_MS: z.coerce.number().int().min(0).default(5000),

  JWT_ACCESS_SECRET: optionalSecret,
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(900),
  JWT_ISSUER: z.string().default("interviewbit"),
  JWT_AUDIENCE: z.string().default("interviewbit-api"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  REFRESH_TOKEN_ROTATION_ENABLED: z.enum(["true", "false"]).default("true"),
  COOKIE_DOMAIN: z.string().optional().or(z.literal("")),
  COOKIE_SECURE: z.enum(["true", "false"]).default("true"),
  COOKIE_SAMESITE: z.enum(["lax", "strict", "none"]).default("lax"),
  CSRF_SECRET: optionalSecret,
  OAUTH_STATE_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),

  EXECUTION_PROVIDER: z.enum(["disabled", "onlinecompiler"]).default("disabled"),
  ONLINECOMPILER_BASE_URL: z.string().url().default("https://api.onlinecompiler.io"),
  ONLINECOMPILER_API_KEY: optionalSecret,
  ONLINECOMPILER_REQUEST_TIMEOUT: z.coerce.number().int().min(100).max(120000).default(10000),
  ONLINECOMPILER_MAX_SOURCE_BYTES: z.coerce.number().int().min(1024).max(100000).default(100000),
  ONLINECOMPILER_MAX_STDIN_LENGTH: z.coerce.number().int().min(1).max(5242880).default(5242880),
  ONLINECOMPILER_MAX_TEST_CASES: z.coerce.number().int().min(1).max(500).default(100),

  AI_PROVIDER: z.enum(["disabled", "gemini", "openai-compatible", "anthropic", "custom"]).default("disabled"),
  AI_API_KEY: optionalSecret,
  AI_MODEL: z.string().optional().or(z.literal("")),
  AI_BASE_URL: optionalUrl,
  AI_REQUEST_TIMEOUT: z.coerce.number().int().min(100).default(30000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).default(2),

  EMAIL_PROVIDER: z.enum(["disabled", "smtp", "resend", "sendgrid", "ses"]).default("disabled"),
  EMAIL_API_KEY: optionalSecret,
  EMAIL_FROM: z.string().optional().or(z.literal("")),
  EMAIL_FROM_NAME: z.string().optional().or(z.literal("")),
  SMTP_HOST: z.string().optional().or(z.literal("")),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_USER: optionalSecret,
  SMTP_PASSWORD: optionalSecret,

  TRANSCRIPTION_PROVIDER: z.enum(["disabled", "groq", "deepgram", "openai-compatible", "custom"]).default("disabled"),
  TRANSCRIPTION_API_KEY: optionalSecret,
  TRANSCRIPTION_MODEL: z.string().optional().or(z.literal("")),
  VOICE_STORAGE_PROVIDER: z.enum(["disabled", "local", "s3-compatible"]).default("disabled"),
  VOICE_STORAGE_BUCKET: z.string().optional().or(z.literal("")),
  VOICE_STORAGE_ACCESS_KEY: optionalSecret,
  VOICE_STORAGE_SECRET_KEY: optionalSecret,

  STORAGE_PROVIDER: z.enum(["local", "s3-compatible"]).default("local"),
  STORAGE_BUCKET: z.string().optional().or(z.literal("")),
  STORAGE_REGION: z.string().optional().or(z.literal("")),
  STORAGE_ACCESS_KEY: optionalSecret,
  STORAGE_SECRET_KEY: optionalSecret,
  STORAGE_ENDPOINT: optionalUrl,

  ENCRYPTION_KEY: optionalSecret,
  WEBHOOK_SECRET: optionalSecret,

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).default(100),
  // Number of trusted reverse-proxy hops. Keep 0 for direct/local traffic.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  BEHAVIOR_ANALYTICS_ENABLED: z.enum(["true", "false"]).default("false"),
  BEHAVIOR_DATA_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),

  JOB_PROCESSING_ENABLED: z.enum(["true", "false"]).default("false"),
  JOB_POLL_INTERVAL: z.coerce.number().int().min(100).default(1000),
  JOB_MAX_RETRIES: z.coerce.number().int().min(0).default(3),

  ML_PROVIDER: z.enum(["local-deterministic", "disabled"]).default("local-deterministic"),
  ML_MODEL_PATH: z.string().optional().or(z.literal("")),
  ML_PREDICTION_ENABLED: z.enum(["true", "false"]).default("false"),
  ML_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.7),

  SENTRY_BACKEND_DSN: optionalUrl,
  VITE_SENTRY_DSN: optionalUrl,
  SENTRY_ENVIRONMENT: z.string().default("development"),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
  SENTRY_DSN: optionalUrl,
  OTEL_EXPORTER_OTLP_ENDPOINT: optionalUrl,
  HEALTH_CHECK_ENABLED: z.enum(["true", "false"]).default("true")
}).superRefine((value, context) => {
  // Browsers reject SameSite=None cookies unless Secure is also enabled.
  if (value.NODE_ENV === "production" && value.COOKIE_SECURE !== "true") {
    context.addIssue({ code: "custom", path: ["COOKIE_SECURE"], message: "COOKIE_SECURE must be true in production" });
  } else if (value.COOKIE_SAMESITE === "none" && value.COOKIE_SECURE !== "true") {
    context.addIssue({ code: "custom", path: ["COOKIE_SECURE"], message: "COOKIE_SECURE must be true when COOKIE_SAMESITE is none" });
  }
});

export type Environment = z.infer<typeof environmentSchema>;

export function loadEnvironment(input: NodeJS.ProcessEnv = process.env): Environment {
  const parsed = environmentSchema.parse(input);
  if (parsed.NODE_ENV === "development") {
    if (!parsed.JWT_ACCESS_SECRET) parsed.JWT_ACCESS_SECRET = randomBytes(48).toString("hex");
    if (!parsed.CSRF_SECRET) parsed.CSRF_SECRET = randomBytes(48).toString("hex");
  }
  if (parsed.NODE_ENV === "production") {
    if (!parsed.JWT_ACCESS_SECRET?.trim()) throw new Error("JWT_ACCESS_SECRET is required in production");
    if (!parsed.CSRF_SECRET?.trim()) throw new Error("CSRF_SECRET is required in production");
    if (parsed.JWT_ACCESS_SECRET.trim().length < 32) throw new Error("JWT_ACCESS_SECRET must be at least 32 characters in production");
    if (parsed.CSRF_SECRET.trim().length < 32) throw new Error("CSRF_SECRET must be at least 32 characters in production");
  }
  return parsed;
}

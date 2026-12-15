import { environmentSchema } from "./environment.js";

function isSet(value: string | undefined): boolean {
  return Boolean(value?.trim());
}

const parsed = environmentSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Environment configuration: INVALID");
  for (const issue of parsed.error.issues) {
    console.error(`- ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exitCode = 1;
} else {
  const env = parsed.data;
  const corsValid = env.CORS_ORIGINS.split(",").every((origin) => {
    try { new URL(origin.trim()); return true; } catch { return false; }
  });

  const databaseUrl = env.DATABASE_URL?.trim() ?? "";
  const directUrl = env.DIRECT_URL?.trim() ?? "";
  const databaseValid = /^postgres(ql)?:\/\//i.test(databaseUrl);
  const directValid = !directUrl || /^postgres(ql)?:\/\//i.test(directUrl);

  const googleValues = [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_CALLBACK_URL];
  const googlePresent = googleValues.some(isSet);
  const googleValid = googlePresent && googleValues.every(isSet);

  const jwtSecretSet = isSet(env.JWT_ACCESS_SECRET) && (env.JWT_ACCESS_SECRET?.trim().length ?? 0) >= 32;
  const csrfSecretSet = isSet(env.CSRF_SECRET) && (env.CSRF_SECRET?.trim().length ?? 0) >= 32;
  const jwtValid = env.NODE_ENV === "development" || env.NODE_ENV === "test"
    ? true
    : jwtSecretSet && csrfSecretSet;

  const onlineCompilerEnabled = env.EXECUTION_PROVIDER === "onlinecompiler";
  const onlineCompilerKey = env.ONLINECOMPILER_API_KEY;
  const onlineCompilerValid = !onlineCompilerEnabled || (isSet(env.ONLINECOMPILER_BASE_URL) && isSet(onlineCompilerKey));

  const aiEnabled = env.AI_PROVIDER !== "disabled";
  const aiSupported = env.AI_PROVIDER === "disabled" || env.AI_PROVIDER === "gemini";
  const aiValid = !aiEnabled || (aiSupported && isSet(env.AI_API_KEY) && isSet(env.AI_MODEL));

  const emailEnabled = env.EMAIL_PROVIDER !== "disabled";
  let emailValid = !emailEnabled;
  if (emailEnabled) {
    emailValid = isSet(env.EMAIL_FROM);
    if (emailValid) {
      emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.EMAIL_FROM ?? "");
    }
    if (env.EMAIL_PROVIDER === "smtp") {
      emailValid = emailValid && isSet(env.SMTP_HOST) && isSet(env.SMTP_PORT ? String(env.SMTP_PORT) : undefined);
    } else {
      emailValid = emailValid && isSet(env.EMAIL_API_KEY);
    }
  }

  const voiceEnabled = env.TRANSCRIPTION_PROVIDER !== "disabled" || env.VOICE_STORAGE_PROVIDER !== "disabled";
  let voiceValid = !voiceEnabled;
  if (voiceEnabled) {
    voiceValid = (env.TRANSCRIPTION_PROVIDER === "disabled" || isSet(env.TRANSCRIPTION_API_KEY))
      && (env.VOICE_STORAGE_PROVIDER === "disabled" || env.VOICE_STORAGE_PROVIDER === "local"
        || (isSet(env.VOICE_STORAGE_BUCKET)
          && isSet(env.VOICE_STORAGE_ACCESS_KEY)
          && isSet(env.VOICE_STORAGE_SECRET_KEY)));
  }

  console.log(`Application configuration: ${corsValid ? "VALID" : "INVALID"}`);
  console.log(`Database configuration: ${databaseValid ? "VALID" : "MISSING"}`);
  console.log(`Google OAuth configuration: ${googlePresent ? (googleValid ? "VALID" : "INCOMPLETE") : "MISSING"}`);
  console.log(`JWT configuration: ${jwtValid ? "VALID" : "MISSING"}`);
  console.log(`OnlineCompiler configuration: ${onlineCompilerEnabled ? (onlineCompilerValid ? "VALID" : "INCOMPLETE") : "DISABLED"}`);
  console.log(`AI configuration: ${aiEnabled ? (aiValid ? "VALID" : "INCOMPLETE") : "DISABLED"}`);
  console.log(`Email configuration: ${emailEnabled ? (emailValid ? "VALID" : "INCOMPLETE") : "DISABLED"}`);
  console.log(`Voice configuration: ${voiceEnabled ? (voiceValid ? "VALID" : "INCOMPLETE") : "DISABLED"}`);

  if (!databaseValid || !directValid || (googlePresent && !googleValid) || !jwtValid
      || (onlineCompilerEnabled && !onlineCompilerValid) || (aiEnabled && !aiValid)
      || (emailEnabled && !emailValid) || (voiceEnabled && !voiceValid)
      || !corsValid) {
    process.exitCode = 1;
  }
}

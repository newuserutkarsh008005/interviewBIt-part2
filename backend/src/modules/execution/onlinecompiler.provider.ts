import type {
  OnlineCompilerRunResult,
  SupportedLanguage,
} from "./types.js";

export type { SupportedLanguage } from "./types.js";

export const ONLINECOMPILER_COMPILERS: Record<SupportedLanguage, string> = {
  c: "gcc-15",
  cpp: "g++-15-cpp20",
  java: "openjdk-25",
  python: "python-3.14",
  javascript: "nodejs-24"
};

export class OnlineCompilerProviderError extends Error {
  constructor(public code: string, message: string, public statusCode = 502) {
    super(message);
  }
}

export type OnlineCompilerConfig = {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
};

export class OnlineCompilerProvider {
  constructor(private config: OnlineCompilerConfig) {}

  async run(options: { language: SupportedLanguage; sourceCode: string; stdin: string }) {
    const compiler = this.compilerFor(options.language);
    return this.request<OnlineCompilerRunResult>("/api/run-code-sync/", {
      compiler,
      code: options.sourceCode,
      input: options.stdin
    });
  }

  async verifySupportedLanguages(): Promise<SupportedLanguage[]> {
    const payload = await this.requestPublic<{ compilers?: Array<{ id: string }> }>("/api/compilers/");
    const supported = new Set((payload.compilers ?? []).map((compiler) => compiler.id));
    return (Object.entries(ONLINECOMPILER_COMPILERS) as Array<[SupportedLanguage, string]>)
      .filter(([, compiler]) => supported.has(compiler))
      .map(([language]) => language);
  }

  private compilerFor(language: SupportedLanguage): string {
    if (!ONLINECOMPILER_COMPILERS[language]) {
      throw new OnlineCompilerProviderError("UNSUPPORTED_LANGUAGE", `Unsupported language: ${language}`, 400);
    }
    return ONLINECOMPILER_COMPILERS[language];
  }

  private async request<T>(path: string, body: unknown): Promise<T> {
    if (!this.config.apiKey) {
      throw new OnlineCompilerProviderError("ONLINECOMPILER_KEY_MISSING", "ONLINECOMPILER_API_KEY is missing", 503);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const response = await fetch(`${this.config.baseUrl.replace(/\/$/, "")}${path}`, {
        method: "POST",
        headers: {
          Authorization: this.config.apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new OnlineCompilerProviderError("ONLINECOMPILER_INVALID_RESPONSE", "OnlineCompiler returned a non-JSON response", 502);
      }

      if (response.status === 401 || response.status === 403 || response.status === 404) {
        throw new OnlineCompilerProviderError("ONLINECOMPILER_INVALID_KEY", "OnlineCompiler rejected the API key", 502);
      }
      if (response.status === 429) {
        throw new OnlineCompilerProviderError("ONLINECOMPILER_QUOTA_EXCEEDED", "OnlineCompiler quota or rate limit exceeded", 429);
      }
      if (response.status === 503) {
        throw new OnlineCompilerProviderError("ONLINECOMPILER_UNAVAILABLE", "OnlineCompiler execution service is unavailable", 503);
      }
      if (!response.ok) {
        // The provider's own message stays here: it can describe our request or account.
        throw new OnlineCompilerProviderError("ONLINECOMPILER_REQUEST_FAILED", "OnlineCompiler request failed", 502);
      }

      return payload as T;
    } catch (error) {
      if (error instanceof OnlineCompilerProviderError) return Promise.reject(error);
      if (error instanceof Error && error.name === "AbortError") {
        throw new OnlineCompilerProviderError("ONLINECOMPILER_TIMEOUT", "OnlineCompiler request timed out", 504);
      }
      throw new OnlineCompilerProviderError("ONLINECOMPILER_UNAVAILABLE", "Could not reach OnlineCompiler", 502);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async requestPublic<T>(path: string): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const baseUrl = this.config.baseUrl.endsWith("/") ? this.config.baseUrl.slice(0, -1) : this.config.baseUrl;
      const response = await fetch(`${baseUrl}${path}`, {
        signal: controller.signal
      });
      if (!response.ok) {
        throw new OnlineCompilerProviderError("ONLINECOMPILER_REQUEST_FAILED", "Could not verify supported compilers", 502);
      }
      try {
        return await response.json() as T;
      } catch {
        throw new OnlineCompilerProviderError("ONLINECOMPILER_INVALID_RESPONSE", "OnlineCompiler returned a non-JSON response", 502);
      }
    } catch (error) {
      if (error instanceof OnlineCompilerProviderError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new OnlineCompilerProviderError("ONLINECOMPILER_TIMEOUT", "OnlineCompiler request timed out", 504);
      }
      throw new OnlineCompilerProviderError("ONLINECOMPILER_UNAVAILABLE", "Could not reach OnlineCompiler", 502);
    } finally {
      clearTimeout(timeout);
    }
  }
}

import { describe, expect, it } from "vitest";
import { loadEnvironment } from "../src/config/environment.js";

describe("production environment security", () => {
  it("requires at least 32 characters for the JWT signing secret", () => {
    expect(() => loadEnvironment({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "short",
      CSRF_SECRET: "c".repeat(32)
    })).toThrow("JWT_ACCESS_SECRET must be at least 32 characters");
  });

  it("requires at least 32 characters for the CSRF signing secret", () => {
    expect(() => loadEnvironment({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "j".repeat(32),
      CSRF_SECRET: "short"
    })).toThrow("CSRF_SECRET must be at least 32 characters");
  });

  it("accepts sufficiently long production signing secrets", () => {
    const env = loadEnvironment({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "j".repeat(32),
      CSRF_SECRET: "c".repeat(32)
    });
    expect(env.NODE_ENV).toBe("production");
  });
  
  it("rejects SameSite=None cookies without Secure", () => {
    expect(() => loadEnvironment({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "j".repeat(32),
      CSRF_SECRET: "c".repeat(32),
      COOKIE_SAMESITE: "none",
      COOKIE_SECURE: "false"
    })).toThrow("COOKIE_SECURE must be true when COOKIE_SAMESITE is none");
  });

  it("accepts SameSite=None cookies when Secure is enabled", () => {
    const env = loadEnvironment({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "j".repeat(32),
      CSRF_SECRET: "c".repeat(32),
      COOKIE_SAMESITE: "none",
      COOKIE_SECURE: "true"
    });
    expect(env.COOKIE_SECURE).toBe("true");
  });
  it("requires secure cookies in production even with SameSite=Lax", () => {
    expect(() => loadEnvironment({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "j".repeat(32),
      CSRF_SECRET: "c".repeat(32),
      COOKIE_SAMESITE: "lax",
      COOKIE_SECURE: "false"
    })).toThrow("COOKIE_SECURE must be true in production");
  });
});

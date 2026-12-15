import { describe, expect, it, vi } from "vitest";
import { csrfTokenMiddleware } from "../src/middleware/security.js";

describe("CSRF cookie configuration", () => {
  it("uses the validated cookie settings and keeps the CSRF cookie readable by the client", () => {
    const cookie = vi.fn();
    const json = vi.fn();
    const response = { cookie, json } as never;
    const env = {
      COOKIE_DOMAIN: "interviewbit.example",
      COOKIE_SECURE: "true" as const,
      COOKIE_SAMESITE: "strict" as const
    };

    csrfTokenMiddleware("csrf-test-secret", env)({} as never, response, vi.fn());

    expect(cookie).toHaveBeenCalledOnce();
    const [name, token, options] = cookie.mock.calls[0]!;
    expect(name).toBe("csrf_token");
    expect(token).toBe(json.mock.calls[0]![0].data.csrfToken);
    expect(options).toEqual({
      httpOnly: false,
      secure: true,
      sameSite: "strict",
      domain: "interviewbit.example",
      path: "/"
    });
  });

  it("does not set a cookie domain when the validated configuration is empty", () => {
    const cookie = vi.fn();
    const json = vi.fn();
    const response = { cookie, json } as never;

    csrfTokenMiddleware("csrf-test-secret", {
      COOKIE_SECURE: "false",
      COOKIE_SAMESITE: "lax"
    })({} as never, response, vi.fn());

    expect(cookie.mock.calls[0]![2]).toEqual({
      httpOnly: false,
      secure: false,
      sameSite: "lax",
      domain: undefined,
      path: "/"
    });
  });
});

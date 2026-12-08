import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addSecureAttribute, isHttpsRequest, isPublicSignUpPath, withSecureCookies } from "./auth-cookies";

const h = (o: Record<string, string>) => new Headers(o);

describe("auth cookies", () => {
  it("knows HTTPS from X-Forwarded-Proto (first hop) or the URL", () => {
    assert.equal(isHttpsRequest(h({ "x-forwarded-proto": "https" })), true);
    assert.equal(isHttpsRequest(h({ "x-forwarded-proto": "https, http" })), true);
    assert.equal(isHttpsRequest(h({ "x-forwarded-proto": "http" }), "https://x"), false);
    assert.equal(isHttpsRequest(h({}), "https://x/api"), true);
    assert.equal(isHttpsRequest(h({}), "http://x/api"), false);
  });

  it("adds Secure once", () => {
    assert.equal(addSecureAttribute("a=1; Path=/; HttpOnly"), "a=1; Path=/; HttpOnly; Secure");
    assert.equal(addSecureAttribute("a=1; Secure; HttpOnly"), "a=1; Secure; HttpOnly");
  });

  it("marks every sign-in cookie Secure over HTTPS and leaves plain HTTP alone", async () => {
    const make = () => {
      const r = new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      r.headers.append("set-cookie", "better-auth.session_token=abc; Path=/; HttpOnly; SameSite=Lax");
      r.headers.append("set-cookie", "better-auth.session_data=def; Path=/; HttpOnly; SameSite=Lax");
      return r;
    };
    const secure = withSecureCookies({ headers: h({ "x-forwarded-proto": "https" }) }, make());
    assert.deepEqual(secure.headers.getSetCookie().map((c) => c.endsWith("; Secure")), [true, true]);
    assert.equal(secure.headers.get("content-type"), "application/json");
    assert.equal(await secure.text(), "{}");
    const plain = withSecureCookies({ headers: h({ "x-forwarded-proto": "http" }) }, make());
    assert.deepEqual(plain.headers.getSetCookie().map((c) => c.includes("Secure")), [false, false]);
  });

  it("blocks the public sign-up endpoint only", () => {
    assert.equal(isPublicSignUpPath("/api/auth/sign-up/email"), true);
    assert.equal(isPublicSignUpPath("/api/auth/SIGN-UP/email"), true);
    assert.equal(isPublicSignUpPath("/api/auth/sign-in/email"), false);
    assert.equal(isPublicSignUpPath("/api/auth/get-session"), false);
  });
});

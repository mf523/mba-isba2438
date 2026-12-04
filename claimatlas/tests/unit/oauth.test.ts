import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  clearSessionCookie,
  newOauthState,
  sessionCookie,
  sessionTokenFor,
  sessionUserIdFrom,
} from "@/lib/identity";

process.env.AUTH_SECRET = "test-secret-for-oauth-suite";

function requestWithCookie(cookie: string): Request {
  return new Request("http://localhost:3000/api/v1/session", {
    headers: { cookie },
  });
}

describe("signed session tokens", () => {
  it("round-trips a userId", () => {
    const request = requestWithCookie(sessionCookie("user-123"));
    expect(sessionUserIdFrom(request)).toBe("user-123");
  });

  it("rejects a tampered signature", () => {
    const token = sessionTokenFor("user-123");
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(sessionUserIdFrom(requestWithCookie(`claimatlas_session=${tampered}`))).toBeNull();
  });

  it("rejects a token signed for a different payload", () => {
    const token = sessionTokenFor("user-123");
    const [encoded] = token.split(".");
    const other = Buffer.from(JSON.stringify({ userId: "admin-999", exp: 9999999999 })).toString("base64url");
    const forged = token.replace(encoded, other);
    expect(sessionUserIdFrom(requestWithCookie(`claimatlas_session=${forged}`))).toBeNull();
  });

  it("rejects expired tokens", () => {
    const payload = Buffer.from(
      JSON.stringify({ userId: "user-123", exp: Math.floor(Date.now() / 1000) - 10 }),
    ).toString("base64url");
    const signature = createHmac("sha256", "test-secret-for-oauth-suite")
      .update(payload)
      .digest("base64url");
    expect(sessionUserIdFrom(requestWithCookie(`claimatlas_session=${payload}.${signature}`))).toBeNull();
  });

  it("clear cookie has Max-Age=0", () => {
    expect(clearSessionCookie()).toContain("Max-Age=0");
  });
});

describe("oauth state", () => {
  it("produces unique signed states", () => {
    const a = newOauthState();
    const b = newOauthState();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[a-f0-9-]+\.[A-Za-z0-9_-]+$/);
  });
});

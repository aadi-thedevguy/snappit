import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { verifyCleanupBearerToken } from "./auth";
import { buildCleanupReportHtml } from "./reportHtml";
import { getRetentionCutoff } from "./retention";

describe("verifyCleanupBearerToken", () => {
  it("accepts a matching Bearer token", () => {
    assert.equal(verifyCleanupBearerToken("Bearer secret-token", "secret-token"), true);
  });

  it("rejects missing or mismatched credentials", () => {
    assert.equal(verifyCleanupBearerToken(null, "secret-token"), false);
    assert.equal(verifyCleanupBearerToken("Bearer wrong", "secret-token"), false);
    assert.equal(verifyCleanupBearerToken("secret-token", "secret-token"), false);
    assert.equal(verifyCleanupBearerToken("Bearer secret-token", undefined), false);
  });
});

describe("buildCleanupReportHtml", () => {
  it("escapes HTML in video titles", () => {
    const html = buildCleanupReportHtml([
      {
        userId: "user-1",
        publicVideoId: "abc",
        title: `<script>alert("x")</script>`,
        createdAt: "2020-01-01T00:00:00.000Z",
      },
    ]);
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script>/);
  });
});

describe("getRetentionCutoff", () => {
  it("subtracts thirty days", () => {
    const now = new Date("2026-04-10T12:00:00.000Z");
    assert.equal(getRetentionCutoff(now, 30).toISOString(), "2026-03-11T12:00:00.000Z");
  });
});

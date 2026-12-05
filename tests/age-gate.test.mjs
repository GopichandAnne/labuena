import assert from "node:assert/strict";
import test from "node:test";
import { ageCookie, isAgeConfirmed, returnPath } from "../backend/age/gate.ts";

const post = (headers = {}) => new Request("https://shop.test/api/age", { method: "POST", headers });

test("only the exact confirmation cookie counts", () => {
  assert.ok(isAgeConfirmed("21"));
  for (const value of [undefined, "", "1", "yes", "18"]) assert.ok(!isAgeConfirmed(value), String(value));
});

test("the confirmation cookie lasts 30 days, is HttpOnly, and is Secure over https", () => {
  assert.equal(ageCookie(post()), "age_ok=21; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure");
  assert.doesNotMatch(ageCookie(new Request("http://localhost/api/age")), /Secure/);
});

test("visitors return to the page they were on, and never to another site", () => {
  assert.equal(returnPath(post(), "/catalog?q=mint#browse"), "/catalog?q=mint#browse");
  assert.equal(returnPath(post({ referer: "https://shop.test/catalog" }), ""), "/catalog");
  assert.equal(returnPath(post({ referer: "https://shop.test/catalog" }), null), "/catalog");
  for (const next of ["https://evil.example/x", "//evil.example/x", "/age-restricted", "/api/age", "javascript:alert(1)"]) {
    assert.equal(returnPath(post({ referer: "https://evil.example/" }), next), "/", next);
  }
});

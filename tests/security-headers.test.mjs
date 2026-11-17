// vercel.json has to repeat the security headers for the files its CDN serves
// without reaching the app. This keeps the copy honest.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAGE_CSP, SECURITY_HEADERS, securityHeaders } from "../server/security-headers.mjs";

const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const asObject = (headers) => Object.fromEntries(headers.map(({ key, value }) => [key, value]));

test("vercel.json carries the same headers as the app", () => {
  const everywhere = vercel.headers.find((entry) => entry.source === "/(.*)");
  assert.deepEqual(asObject(everywhere.headers), { ...SECURITY_HEADERS });

  // Pages only: the API, and the OAuth consent page under it, are left alone.
  const pages = vercel.headers.find((entry) => entry.headers.some((header) => header.key === "Content-Security-Policy"));
  assert.equal(pages.source, "/((?!api/).*)");
  assert.deepEqual(asObject(pages.headers), { "Content-Security-Policy": PAGE_CSP });
});

test("the policy allows nothing inline and nothing unexpected", () => {
  assert.doesNotMatch(PAGE_CSP, /script-src[^;]*'unsafe-(inline|eval)'/);
  assert.doesNotMatch(PAGE_CSP.replace(/style-src-attr[^;]*/, ""), /unsafe-inline/);
  assert.match(PAGE_CSP, /frame-ancestors 'none'/);
  assert.match(PAGE_CSP, /object-src 'none'/);
});

test("pages get the policy, API responses do not", () => {
  const run = (path, secure = false) => {
    const headers = {};
    securityHeaders()({ path, secure }, { setHeader: (name, value) => (headers[name] = value) }, () => {});
    return headers;
  };
  assert.equal(run("/")["Content-Security-Policy"], PAGE_CSP);
  assert.equal(run("/r/abc")["Content-Security-Policy"], PAGE_CSP);
  assert.equal(run("/api/receipts")["Content-Security-Policy"], undefined);
  assert.equal(run("/api/receipts")["X-Frame-Options"], "DENY");
  assert.equal(run("/", true)["Strict-Transport-Security"], "max-age=31536000");
  assert.equal(run("/")["Strict-Transport-Security"], undefined);
});

import assert from "node:assert/strict";
import { it } from "node:test";

it("falls back to the local development URL when HARNESS_PUBLIC_URL is not set", async (t) => {
  const saved = process.env.HARNESS_PUBLIC_URL;
  t.after(() => {
    if (saved === undefined) delete process.env.HARNESS_PUBLIC_URL; else process.env.HARNESS_PUBLIC_URL = saved;
  });
  delete process.env.HARNESS_PUBLIC_URL;

  const { siteUrl } = await import("./public-url");

  assert.equal(siteUrl().href, "http://localhost:3000/");
});

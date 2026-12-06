import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { cn } from "./class-name";

const css = readFileSync(new URL("../../../app/globals.css", import.meta.url), "utf8");
const tokens = (prefix: string) => [...css.matchAll(new RegExp(`^\\s*--${prefix}-([a-z0-9]+(?:-[a-z0-9]+)*):`, "gm"))].map(match => match[1]);

it("keeps every type step beside a text color and lets a later step replace an earlier size", () => {
  const steps = tokens("text");
  assert.ok(steps.includes("caption") && steps.includes("display-hero"));
  for (const step of steps) {
    assert.equal(cn(`text-${step}`, "text-quiet"), `text-${step} text-quiet`);
    assert.equal(cn("text-sm leading-5", `text-${step}`), `text-${step}`);
  }
});

it("lets a later container width replace an earlier one", () => {
  const widths = tokens("container");
  assert.ok(widths.includes("app"));
  for (const width of widths) assert.equal(cn("max-w-3xl", `max-w-${width}`), `max-w-${width}`);
});

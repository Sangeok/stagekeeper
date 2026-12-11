import assert from "node:assert/strict";
import { it } from "node:test";
import { compareTokens, findSizeOverrides, findTextUnderlines, parseCssTokens, parseDesignTokens } from "./verify-design-tokens.mjs";

const design = `---
version: alpha
name: Fixture
description: "Fixture: tokens"
colors:
  ground: "#fbfaf8"
  mine: "#1a51bd"
colors-dark:
  ground: "#0f0d0b"
  mine: "#73b6fa"
typography:
  caption:
    fontFamily: Schibsted Grotesk
    fontSize: 11px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.06em
  display:
    fontFamily: Schibsted Grotesk
    fontSize: clamp(28px, 2vw + 20px, 40px)
    lineHeight: 1.05
containers:
  app: 800px
---

# Body
`;

const css = `@import "tailwindcss";
:root {
  color-scheme: light;
  --ground: #fbfaf8;
  --mine: #1a51bd;
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --ground: #0f0d0b;
    --mine: #73b6fa;
  }
}
@theme inline {
  --color-*: initial;
  --color-ground: var(--ground);
}
@theme {
  --text-*: initial;
  --text-caption: 11px;
  --text-caption--line-height: 16px;
  --text-caption--letter-spacing: 0.06em;
  --text-caption--font-weight: 500;
  --text-display: clamp(28px, 2vw + 20px, 40px);
  --text-display--line-height: 1.05;
  --container-app: 800px;
}
`;

const problems = (cssText = css, designText = design) => compareTokens(parseDesignTokens(designText), parseCssTokens(cssText));

it("accepts a stylesheet whose colors, type steps and containers match the design document", () => {
  assert.deepEqual(problems(), []);
});

it("names each token whose stylesheet value differs from or is missing in the design document", () => {
  assert.deepEqual(problems(css.replace("--mine: #73b6fa;", "--mine: #73b6fb;")), ["colors-dark.mine: design.md says #73b6fa, globals.css says #73b6fb"]);
  assert.deepEqual(problems(css.replace("--text-caption--line-height: 16px;", "")), ["typography.caption.lineHeight: design.md says 16px, globals.css says nothing"]);
  assert.deepEqual(problems(css.replace("--text-display--line-height: 1.05;", "--text-display--line-height: 1.05;\n  --text-display--letter-spacing: -0.025em;")), ["typography.display.letterSpacing: design.md says nothing, globals.css says -0.025em"]);
  assert.deepEqual(problems(css.replace("--container-app: 800px;", "--container-app: 800px;\n  --container-wide: 1200px;\n  --text-huge: 60px;")), [
    "typography.huge: globals.css defines it, design.md does not",
    "containers.wide: globals.css defines it, design.md does not",
  ]);
  assert.deepEqual(problems(css.replace("  --ground: #fbfaf8;\n", "")), ["colors.ground: design.md says #fbfaf8, globals.css says nothing"]);
});

it("requires the stylesheet to close the type scale", () => {
  assert.deepEqual(problems(css.replace("--text-*: initial;", "")), ["globals.css must reset Tailwind's type scale with --text-*: initial"]);
});

it("refuses front matter it cannot read instead of comparing nothing", () => {
  assert.throws(() => parseDesignTokens("# no front matter"), /front matter/);
  assert.throws(() => parseDesignTokens("---\ncolors:\n  - ground\n---\n"), /unsupported/);
});

it("flags sizing overrides outside the token scale, with their line", () => {
  const source = [
    'const a = <p className="text-[13px] md:text-[15px] leading-[21px] tracking-[0.06em]" />;',
    'const b = <h1 className="max-w-[800px] text-lg [&_h2]:text-xl type-display text-2xl" />;',
    'const c = cn("text-base", \`text-[clamp(34px,4.2vw,54px)]\`);',
  ].join("\n");

  assert.deepEqual(findSizeOverrides(source).map(({ line, value }) => `${line} ${value}`), [
    "1 text-[13px]", "1 text-[15px]", "1 leading-[21px]", "1 tracking-[0.06em]",
    "2 max-w-[800px]", "2 text-lg", "2 text-xl", "2 type-display", "2 text-2xl",
    "3 text-base", "3 text-[clamp(34px,4.2vw,54px)]",
  ]);
});

it("allows type and container tokens, reading measures, layout expressions and other arbitrary sizes", () => {
  const source = 'const a = <div className="text-caption text-xs text-sm text-lead text-title text-heading text-display text-display-hero text-code leading-7 tracking-tight max-w-app max-w-docs max-w-[52ch] max-w-3xl grid-cols-[11rem_minmax(0,1fr)] w-[calc(100%_-_2rem)] size-[18px] min-w-[132px] text-quiet text-lg-ish" />;';
  assert.deepEqual(findSizeOverrides(source), []);
});

it("flags every text underline class, with its line", () => {
  const source = [
    'const a = <a className="text-sm underline underline-offset-[3px] hover:underline" />;',
    'const b = cn("[&_a]:underline [&_a]:underline-offset-4", active && "font-medium no-underline!");',
  ].join("\n");

  assert.deepEqual(findTextUnderlines(source).map(({ line, value }) => `${line} ${value}`), [
    "1 underline", "1 underline-offset-[3px]", "1 underline",
    "2 underline", "2 underline-offset-4", "2 no-underline!",
  ]);
});

it("allows tab bars, borders and words that only contain the class name", () => {
  const source = 'const a = <a className="border-b-2 border-ink font-medium text-ink" title="underlined thunderline" />;';
  assert.deepEqual(findTextUnderlines(source), []);
});

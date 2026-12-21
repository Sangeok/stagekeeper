import assert from "node:assert/strict";
import { test } from "node:test";
import { docBasis, expectedLines, foundIn, linkedDocs, plain, section } from "./basis.mjs";

const BODY = `## Summary

<!-- Say why first. -->
The usage bar is drawn with tokens.

\`\`\`md
## Not a heading
\`\`\`

### Details
- **Plan** shows "(current)".

## Related

- [bug](docs/bugs/active/usage-bar.md)
- https://github.com/Sangeok/stagekeeper/blob/dev/docs/proposals/active/ci-screen-judge.md
- ../../docs/bugs/active/usage-bar.md
<!-- docs/bugs/active/hidden.md -->
`;

test("a section runs to the next heading of level one or two, keeps fenced lines and drops comments", () => {
  assert.equal(section(BODY, "Summary"), "The usage bar is drawn with tokens.\n\n```md\n## Not a heading\n```\n\n### Details\n- **Plan** shows \"(current)\".");
  assert.equal(section(BODY, "Screens"), "");
  assert.equal(section(null, "Summary"), "");
});

test("linked bug and proposal documents are found in relative links and repository URLs once each, outside comments", () => {
  assert.deepEqual(linkedDocs(section(BODY, "Related")), ["docs/bugs/active/usage-bar.md", "docs/proposals/active/ci-screen-judge.md"]);
  assert.deepEqual(linkedDocs("- docs/architecture/fsd.md\n- #656"), []);
});

test("a bug record gives its Expected lines with their indented continuation, and a proposal its Goal and Verification Plan", () => {
  const bug = "- Actual: the bar is red.\n- Expected: the bar has no risk colour\n  at 100%.\n- Impact: users worry.\n  - Expected: nested stays out of the first item";
  assert.equal(expectedLines(bug), "the bar has no risk colour at 100%.\nnested stays out of the first item");
  assert.equal(docBasis("docs/bugs/active/x.md", bug), expectedLines(bug));
  const proposal = "# Title\n\n## Goal\n\nShow the plan.\n\n## Current State\n\nOld.\n\n## Verification Plan\n\n- The plan column is grey.\n";
  assert.equal(docBasis("docs/proposals/active/x.md", proposal), "## Goal\n\nShow the plan.\n\n## Verification Plan\n\n- The plan column is grey.");
});

test("statements are found in the basis after markdown, line breaks, quote styles and letter case are set aside", () => {
  const source = "- **Use this project** has a fixed\n  width; [the link](https://x) says \u{201C}Open\u{201D}.";
  assert.equal(plain(source), 'use this project has a fixed width; the link says "open".');
  assert.equal(foundIn("Use this project has a fixed width", source), true);
  assert.equal(foundIn('the link says "Open"', source), true);
  assert.equal(foundIn("Use this project has a flexible width", source), false);
  assert.equal(foundIn("  ", source), false);
});

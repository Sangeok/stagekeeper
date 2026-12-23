import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkflowDesignExamples } from "./workflow-design-examples";

const render = (query: string) => renderToStaticMarkup(createElement(WorkflowDesignExamples, { query }));

it("finds a design by the intended output and explains its limits without offering any write action", () => {
  const html = render("ANNOUNCEMENT export");
  assert.match(html, /Prepare a release announcement/);
  assert.match(html, /approved revision without posting/);
  assert.match(html, /If the draft changes, ask for approval again/);
  assert.match(html, /cannot be added or run/);
  assert.doesNotMatch(html, /<button|<form|<a\b|Prepare a design handoff/);
});

it("shows an alternative purpose without requiring a repository and leaves unrelated searches alone", () => {
  const html = render("specifications accessibility");
  assert.match(html, /Prepare a design handoff/);
  assert.match(html, /No source code is changed/);
  assert.doesNotMatch(html, /release announcement|Development repository/);
  assert.equal(render("no-such-design-456"), "");
});

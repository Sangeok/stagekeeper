import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import { NewProjectForm, ProjectRegistrationResult, formMode } from "./new-project-form";
import { toCreateProjectState } from "../model/create-project-result";

it("keeps the URL input while typing, even once a repository parses", () => {
  assert.equal(formMode(true, false), "manual");
  assert.equal(formMode(true, true), "manual");
  assert.equal(formMode(false, true), "chosen");
  assert.equal(formMode(false, false), "picker");
});

it("renders different copy for empty success and failure while preserving URL entry", () => {
  const render = (repoLoadFailed: boolean) => renderToStaticMarkup(createElement(NewProjectForm, {
    action: async () => ({ status: "idle" as const }), mcpUrl: "https://example.test/api/mcp", defaultOwner: "user", repos: [], repoLoadFailed,
  }));
  assert.match(render(false), /No public repositories found\. Paste a URL\./);
  assert.doesNotMatch(render(false), /load your repositories/);
  assert.match(render(true), /load your repositories\. Paste a URL\./);
  for (const failed of [false, true]) assert.match(render(failed), /Repository URL/);
});

it("keeps the connected picker and explicit paste action when the public list fails", () => {
  const html = renderToStaticMarkup(createElement(NewProjectForm, {
    action: async () => ({ status: "idle" as const }), mcpUrl: "https://example.test/api/mcp", defaultOwner: "user", repos: [], repoLoadFailed: true,
    picker: { userKey: "user", connection: { available: true, status: "connected", revision: 3, notice: null } },
  }));
  assert.match(html, /Manage repository access/);
  assert.match(html, /Paste a repository URL/);
  assert.doesNotMatch(html, /Couldn't load your repositories/);
});

it("renders actual stored identity and points a created project to Settings → Tokens and init instead of revealing a token", () => {
  for (const result of [{ status: "created", slug: "stored", projectId: "p" }, { status: "existing", slug: "preserved", projectId: "p" }, { status: "disconnected", slug: "preserved", reason: "disconnected" }] as const) {
    const state = toCreateProjectState(result);
    if (state.status !== "created" && state.status !== "existing" && state.status !== "disconnected") throw new Error("Unexpected registration state");
    const html = renderToStaticMarkup(createElement(ProjectRegistrationResult, { state, mcpUrl: "http://…/api/mcp" }));
    assert.ok(html.includes(`/p/${result.slug}`));
    assert.doesNotMatch(html, /HARNESS_TOKEN|hu_|hs_|ho_|No new token/);
    if (result.status === "created") {
      assert.match(html, /Project created/);
      assert.match(html, /<a[^>]*href="\/settings\/tokens"[^>]*>Settings → Tokens<\/a>/);
      assert.match(html, /<code[^>]*>\/harness:init<\/code>/); assert.match(html, /<code[^>]*>\$harness-init<\/code>/);
      const missing = missingUnits(copyLock("project-created"), html);
      assert.deepEqual(missing, [], lockFailure("project-created", missing));
      const text = visibleText(html);
      assert.ok(text.indexOf("Settings → Tokens") < text.indexOf("/harness:init"), "token step comes before init");
    } else assert.doesNotMatch(html, /Project created|Settings → Tokens/);
    if (result.status === "existing") assert.match(html, /Use the existing project\./);
    if (result.status === "disconnected") assert.match(html, /Reconnect repository/);
  }
});

import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DocsApprovalGatesPage } from "./approval-gates-page";
import { DocsAutomationPage } from "./automation-page";
import { sectionId } from "./docs-heading";
import { DocsGettingStartedPage } from "./getting-started-page";
import { DocsOverviewPage } from "./overview-page";
import { DocsSecurityPage } from "./security-page";

const pages: Record<string, () => ReactElement> = {
  overview: DocsOverviewPage,
  "getting-started": DocsGettingStartedPage,
  automation: DocsAutomationPage,
  "approval-gates": DocsApprovalGatesPage,
  security: DocsSecurityPage,
};

it("builds a section address from the title without its step number", () => {
  assert.equal(sectionId("1. Connect a repository"), "connect-a-repository");
  assert.equal(sectionId("Where the connection is saved, and how it ends"), "where-the-connection-is-saved-and-how-it-ends");
});

it("gives every section of every page its own address and a link to it", () => {
  for (const [name, page] of Object.entries(pages)) {
    const html = renderToStaticMarkup(createElement(page));
    const sections = [...html.matchAll(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/g)].map(([, attributes, body]) => ({
      id: attributes.match(/\bid="([^"]*)"/)?.[1],
      href: body.match(/<a[^>]*href="([^"]*)"/)?.[1],
    }));
    assert.ok(sections.length > 0, name);
    for (const section of sections) {
      assert.match(section.id ?? "", /^[a-z][a-z0-9-]*$/, name);
      assert.equal(section.href, `#${section.id}`, name);
    }
    assert.equal(new Set(sections.map((section) => section.id)).size, sections.length, name);
  }
});

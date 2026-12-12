import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppHeader } from "./app-header";
import { BrandHeader } from "./brand-header";

it("links Devices to the Connected devices page", () => {
  const html = renderToStaticMarkup(createElement(AppHeader, { login: "owner" }));

  assert.match(html, /<a[^>]*href="\/settings\/devices"[^>]*>Devices<\/a>/);
  assert.doesNotMatch(html, /settings\/tokens|>Tokens</);
});

it("links the GitHub login to the Account page", () => {
  const html = renderToStaticMarkup(createElement(AppHeader, { login: "owner" }));

  assert.match(html, /<a[^>]*href="\/settings\/account"[^>]*><span>Settings<\/span><span[^>]*>owner<\/span><\/a>/);
});

it("links the four account settings pages and marks only the current tab", () => {
  const tabs = [
    ["account", "/settings/account", "Account"],
    ["devices", "/settings/devices", "Devices"],
    ["usage", "/settings/usage", "Usage"],
    ["billing", "/billing", "Billing"],
  ] as const;
  for (const [settingsTab, current] of tabs) {
    const html = renderToStaticMarkup(createElement(AppHeader, { login: "owner", plan: "pro", settingsTab }));
    const nav = html.match(/<nav aria-label="Settings"[^>]*>(.*?)<\/nav>/)?.[1];
    assert.ok(nav);
    const links = [...nav.matchAll(/<a([^>]*?)href="([^"]+)"([^>]*)>([^<]*)<\/a>/g)];
    assert.deepEqual(links.map(([, , href, , label]) => [href, label]), tabs.map(([, href, label]) => [href, label]));
    assert.deepEqual(links.filter(([link]) => link.includes('aria-current="page"')).map(([, , href]) => href), [current]);
    assert.match(html, /href="\/billing"[^>]*>Pro<\/a>/);
  }
});

it("marks the current project first in the switcher and keeps each name on one line", () => {
  const long = "An unusually long project name that keeps going";
  const html = renderToStaticMarkup(createElement(AppHeader, { login: "owner", project: { slug: "demo", name: "Demo shop" },
    projects: [{ slug: "demo", name: "Demo shop" }, { slug: "long", name: long }] }));
  const menu = html.slice(html.indexOf("<ul"));

  assert.match(menu, /^<ul[^>]*><li aria-current="true"[^>]*><span title="Demo shop"[^>]*>Demo shop<\/span><span[^>]*>Current<\/span><\/li>/);
  assert.doesNotMatch(menu, /href="\/p\/demo"/);
  assert.match(menu, new RegExp(`<a title="${long}" class="[^"]*truncate[^"]*" href="/p/long"`));
});

it("keeps only the name, linked to the projects list, when no account data can be shown", () => {
  const html = renderToStaticMarkup(createElement(BrandHeader));

  assert.deepEqual([...html.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, text]) => [href, text]), [["/projects", "Stagekeeper"]]);
});

import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { RunnerFacts } from "../model/runner";
import type { Turn } from "../model/turn";
import { TurnBar } from "./turn-bar";

const RENDERED = "2026-10-20T12:00:00.000Z";
const minutesAgo = (n: number) => new Date(Date.parse(RENDERED) - n * 60_000).toISOString();
const noRunner: RunnerFacts = { runner: null, paused: false, renderedAt: RENDERED };
const sessionWork = (activeAt: string | null): Turn => ({ kind: "theirs", detail: "ITEM-01 is waiting for dev", next: [], activeAt, lastActivity: minutesAgo(90) });

it("draws the agents' ink bar only while their work moves and a hairline while it waits for your session", () => {
  assert.match(renderToStaticMarkup(createElement(TurnBar, { turn: sessionWork(minutesAgo(5)), runner: noRunner })), /bg-ink/);
  assert.match(renderToStaticMarkup(createElement(TurnBar, { turn: sessionWork(null), runner: noRunner })), /bg-rule/);
});

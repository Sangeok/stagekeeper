import assert from "node:assert/strict";
import { it } from "node:test";
import type { ServiceGuidanceSnapshot } from "./guidance";
import { watchServiceGuidance } from "./watch-guidance";

function fixture(initiallyVisible = true) {
  type Timer = { at: number; work: () => void };
  const timers = new Set<Timer>();
  const requests: { signal: AbortSignal; resolve: (snapshot: ServiceGuidanceSnapshot | null) => void; reject: (error: Error) => void }[] = [];
  const shown: (ServiceGuidanceSnapshot | null)[] = [];
  let time = 0;
  let visibility: (visible: boolean) => void = () => {};
  let focus: () => void = () => {};
  const stop = watchServiceGuidance({
    visible: () => initiallyVisible,
    observeActivity: (onVisibility, onFocus) => {
      visibility = onVisibility;
      focus = onFocus;
      return () => { visibility = () => {}; focus = () => {}; };
    },
    clock: () => time,
    schedule: (work, delay) => {
      const timer = { at: time + delay, work };
      timers.add(timer);
      return () => { timers.delete(timer); };
    },
    load: signal => new Promise((resolve, reject) => { requests.push({ signal, resolve, reject }); }),
  }, snapshot => { shown.push(snapshot); });
  async function advance(through: number) {
    for (;;) {
      const timer = [...timers].filter(({ at }) => at <= through).sort((a, b) => a.at - b.at)[0];
      if (!timer) break;
      time = timer.at;
      timers.delete(timer);
      timer.work();
      await Promise.resolve();
    }
    time = through;
  }
  return { requests, shown, stop, advance, visibility: (value: boolean) => visibility(value), focus: () => focus() };
}

const now = new Date("2026-12-13T14:30:00.000Z");
const iso = (after: number) => new Date(now.getTime() + after).toISOString();
const display = (asOf: number, at: number | null = null): ServiceGuidanceSnapshot => ({
  version: 1, asOf: iso(asOf), surface: "projects", projectGuide: true, nextChangeAt: at === null ? null : iso(at), notice: null,
});

it("revalidates at 45 seconds, keeps the current render and ignores an identical successful refresh", async () => {
  const view = fixture();
  try {
    view.requests[0].resolve(display(0));
    await Promise.resolve();
    assert.deepEqual(view.shown, [display(0)]);
    await view.advance(44_999);
    assert.equal(view.requests.length, 1);
    await view.advance(45_000);
    assert.equal(view.requests.length, 2);
    assert.deepEqual(view.shown, [display(0)]);
    view.requests[1].resolve(display(45_000));
    await Promise.resolve();
    assert.deepEqual(view.shown, [display(0)]);
    await view.advance(60_000);
    assert.deepEqual(view.shown, [display(0)]);
    view.focus();
    view.focus();
    assert.equal(view.requests.length, 3);
    assert.deepEqual(view.shown, [display(0)]);
    view.requests[2].reject(new Error("unavailable"));
    await Promise.resolve();
    assert.deepEqual(view.shown, [display(0), null]);
  } finally { view.stop(); }
});

it("clears content at the scheduled transition or maximum lease even when the request is delayed", async () => {
  for (const next of [10_000, null]) {
    const view = fixture();
    try {
      view.requests[0].resolve(display(0, next));
      await Promise.resolve();
      const expiry = next ?? 60_000;
      await view.advance(expiry - 1);
      assert.deepEqual(view.shown, [display(0, next)]);
      await view.advance(expiry);
      assert.deepEqual(view.shown, [display(0, next), null]);
      assert.equal(view.requests.length, 2);
      if (next === null) assert.equal(view.requests[1].signal.aborted, true);
    } finally { view.stop(); }
  }
});

it("requests nothing when hidden and never restores an aborted response after regaining visibility", async () => {
  const view = fixture(false);
  try {
    await view.advance(45_000);
    assert.equal(view.requests.length, 0);
    view.visibility(true);
    view.requests[0].resolve(display(45_000));
    await Promise.resolve();
    view.focus();
    assert.equal(view.requests.length, 2);
    view.visibility(false);
    assert.equal(view.requests[1].signal.aborted, true);
    assert.deepEqual(view.shown, [display(45_000), null]);
    view.focus();
    assert.equal(view.requests.length, 2);
    view.visibility(true);
    assert.equal(view.requests.length, 3);
    view.requests[1].resolve(display(45_000));
    await Promise.resolve();
    assert.deepEqual(view.shown, [display(45_000), null]);
    view.requests[2].resolve(display(47_000));
    await Promise.resolve();
    assert.deepEqual(view.shown, [display(45_000), null, display(47_000)]);
    view.stop();
    await view.advance(120_000);
    assert.equal(view.requests.length, 3);
  } finally { view.stop(); }
});

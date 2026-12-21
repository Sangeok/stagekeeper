import type { ServiceGuidanceSnapshot } from "./guidance";

const REFRESH_MS = 45_000;
const EXPIRY_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
const RETRY_FLOOR_MS = 250;

type WatchEnvironment = {
  visible: () => boolean;
  observeActivity: (onVisibility: (visible: boolean) => void, onFocus: () => void) => () => void;
  load: (signal: AbortSignal) => Promise<ServiceGuidanceSnapshot | null>;
  clock: () => number;
  schedule: (work: () => void, delay: number) => () => void;
};

export function watchServiceGuidance(env: WatchEnvironment, present: (snapshot: ServiceGuidanceSnapshot | null) => void): () => void {
  let active = false;
  let flight: AbortController | undefined;
  let cancelPoll: (() => void) | undefined;
  let cancelExpiry: (() => void) | undefined;
  let cancelTimeout: (() => void) | undefined;
  let validUntil = 0;
  let displayed: string | null = null;

  function show(snapshot: ServiceGuidanceSnapshot | null) {
    const next = snapshot && (snapshot.notice || snapshot.projectGuide)
      ? JSON.stringify([snapshot.surface, snapshot.projectGuide, snapshot.notice]) : null;
    if (next === displayed) return;
    displayed = next;
    present(next === null ? null : snapshot);
  }

  function expire() {
    cancelExpiry?.();
    validUntil = 0;
    show(null);
  }

  function cancel() {
    cancelPoll?.();
    cancelTimeout?.();
    flight?.abort();
    flight = undefined;
  }

  async function refresh() {
    if (!active || flight) return;
    cancelPoll?.();
    if (validUntil && env.clock() >= validUntil) expire();
    const controller = new AbortController();
    flight = controller;
    const started = env.clock();
    const stopTimeout = env.schedule(() => controller.abort(), REQUEST_TIMEOUT_MS);
    cancelTimeout = stopTimeout;
    let snapshot: ServiceGuidanceSnapshot | null;
    try {
      snapshot = await env.load(controller.signal);
    } catch {
      snapshot = null;
    } finally {
      stopTimeout();
    }
    if (flight !== controller || !active) return;
    flight = undefined;
    const elapsed = env.clock() - started;
    const lease = snapshot?.nextChangeAt ? Math.min(EXPIRY_MS, Date.parse(snapshot.nextChangeAt) - Date.parse(snapshot.asOf)) : EXPIRY_MS;
    const remaining = lease - elapsed;
    if (!snapshot || controller.signal.aborted || remaining <= 0) {
      expire();
      const delay = snapshot && remaining <= 0 ? RETRY_FLOOR_MS : Math.max(RETRY_FLOOR_MS, REFRESH_MS - elapsed);
      cancelPoll = env.schedule(() => { void refresh(); }, delay);
      return;
    }
    validUntil = started + lease;
    cancelExpiry?.();
    show(snapshot);
    cancelExpiry = env.schedule(() => {
      expire();
      void refresh();
    }, remaining);
    if (REFRESH_MS < lease) cancelPoll = env.schedule(() => { void refresh(); }, Math.max(RETRY_FLOOR_MS, REFRESH_MS - elapsed));
  }

  function visibilityChanged(visible: boolean) {
    if (visible === active) return;
    active = visible;
    if (visible) {
      void refresh();
    } else {
      cancel();
      expire();
    }
  }

  const unobserve = env.observeActivity(visibilityChanged, () => { void refresh(); });
  visibilityChanged(env.visible());
  return () => {
    active = false;
    cancel();
    cancelExpiry?.();
    unobserve();
  };
}

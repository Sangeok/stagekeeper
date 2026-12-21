import { classifyUsageReferrer, classifyUsageScreen } from "./screen";
import { createUsageTracker, type UsageObservation } from "./tracker";

let observation: ReturnType<typeof observeBrowser> | undefined;
let mounts = 0;

async function sendUsageEvent(event: UsageObservation) {
  try {
    const response = await fetch("/api/usage-events", {
      method: "POST",
      mode: "same-origin",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        version: 1,
        actor: "browser",
        eventId: crypto.randomUUID(),
        occurredAt: new Date().toISOString(),
        ...event,
      }),
    });
    return response.status;
  } catch {
    return;
  }
}

function observeBrowser() {
  let acceptingEvents = true;
  const tracker = createUsageTracker(
    classifyUsageReferrer(document.referrer, window.location.origin),
    () => performance.now(),
    (event) => {
      if (!acceptingEvents) return;
      void sendUsageEvent(event).then((status) => {
        if (status !== 403 && status !== 404) return;
        acceptingEvents = false;
        stop();
      });
    },
  );
  let pageActive = true;
  const onVisibility = () => tracker.setVisible(pageActive && document.visibilityState === "visible");
  const onPageHide = () => { pageActive = false; onVisibility(); };
  const onPageShow = () => { pageActive = true; onVisibility(); };

  const onClick = ({ target }: MouseEvent) => {
    if (!(target instanceof Element)) return;
    const control = target.closest("a[data-usage-action], button[data-usage-action]");
    if (!control || control.matches(":disabled")) return;
    const action = control.getAttribute("data-usage-action");
    if (action === "new_project" || action === "open_pipeline") {
      tracker.captureAction({ name: "action_clicked", detail: action })?.();
    }
    if (action === "connect") tracker.captureAction({ name: "setup_attempted", detail: action })?.();
  };
  const onSubmit = ({ target }: SubmitEvent) => {
    if (!(target instanceof HTMLFormElement)) return;
    const action = target.getAttribute("data-usage-action");
    if (action === "sign_in") tracker.captureAction({ name: "action_clicked", detail: action })?.();
    if (action === "register") tracker.captureAction({ name: "setup_attempted", detail: action })?.();
  };

  document.addEventListener("click", onClick, true);
  document.addEventListener("submit", onSubmit, true);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  onVisibility();

  function stop() {
    onPageHide();
    acceptingEvents = false;
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("submit", onSubmit, true);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("pageshow", onPageShow);
  }

  return { tracker, stop };
}

export function mountUsageObservation(origin: string): (() => void) | undefined {
  const { origin: currentOrigin, protocol, hostname, port } = window.location;
  if (currentOrigin !== origin || protocol !== "http:" || !port || !window.isSecureContext
    || (hostname !== "localhost" && hostname !== "127.0.0.1")) return undefined;
  observation ??= observeBrowser();
  mounts++;
  return () => {
    mounts--;
    queueMicrotask(() => {
      if (mounts > 0) return;
      observation?.stop();
      observation = undefined;
    });
  };
}

export function observeUsagePath(pathname: string | null) {
  if (mounts > 0) observation?.tracker.changeScreen(classifyUsageScreen(pathname));
}

export function captureInstallCopy(): (() => void) | undefined {
  const active = observation;
  const report = mounts > 0 ? active?.tracker.captureAction({ name: "action_clicked", detail: "install_copy" }) : undefined;
  if (report) return () => { if (mounts > 0 && active === observation) report(); };
}

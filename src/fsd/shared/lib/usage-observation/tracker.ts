import type { UsageReferrer, UsageScreen } from "./screen";

type UsageAction =
  | { name: "action_clicked"; detail: "install_copy" | "sign_in" | "new_project" | "open_pipeline" }
  | { name: "setup_attempted"; detail: "connect" | "register" };

export type UsageObservation = { screen: UsageScreen } & (UsageAction
  | { name: "page_viewed"; detail: UsageReferrer }
  | { name: "navigation_taken"; detail: UsageScreen }
  | { name: "visible_interval"; detail: "visible"; seconds: number });

export function createUsageTracker(
  entry: UsageReferrer,
  clock: () => number,
  send: (observation: UsageObservation) => void,
) {
  let screen: UsageScreen | null = null;
  let lastViewed: UsageScreen | null = null;
  let referrer = entry;
  let visible = false;
  let visibleSince: number | null = null;

  function closeInterval() {
    if (!screen || visibleSince === null) return;
    const seconds = Math.min(1800, Math.floor((clock() - visibleSince) / 1000));
    visibleSince = null;
    if (seconds >= 1) send({ name: "visible_interval", screen, detail: "visible", seconds });
  }

  function showScreen() {
    if (!screen || !visible || visibleSince !== null) return;
    visibleSince = clock();
    if (lastViewed === screen) return;
    if (lastViewed) send({ name: "navigation_taken", screen: lastViewed, detail: screen });
    send({ name: "page_viewed", screen, detail: referrer });
    lastViewed = screen;
    referrer = "internal";
  }

  return {
    changeScreen(next: UsageScreen | null) {
      if (screen === next) return;
      closeInterval();
      if (!next || !visible) lastViewed = null;
      screen = next;
      showScreen();
    },
    setVisible(next: boolean) {
      visible = next;
      if (next) showScreen();
      else closeInterval();
    },
    captureAction(action: UsageAction) {
      if (!screen || !visible) return undefined;
      const observation = { ...action, screen };
      return () => send(observation);
    },
  };
}

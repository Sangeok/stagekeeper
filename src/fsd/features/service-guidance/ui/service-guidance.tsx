"use client";

import { useEffect, useState } from "react";
import { docsPath } from "@/fsd/shared/routes/docs";
import { ButtonLink } from "@/fsd/shared/ui/button";
import { parseServiceGuidance, type GuidanceSurface, type ServiceGuidanceSnapshot } from "../model/guidance";
import { watchServiceGuidance } from "../model/watch-guidance";

const visible = () => document.visibilityState === "visible";

function observeActivity(onVisibility: (active: boolean) => void, onFocus: () => void): () => void {
  const update = () => onVisibility(visible());
  const pause = () => onVisibility(false);
  const refresh = () => {
    update();
    if (visible()) onFocus();
  };
  document.addEventListener("visibilitychange", update);
  window.addEventListener("focus", refresh);
  window.addEventListener("pagehide", pause);
  window.addEventListener("pageshow", update);
  return () => {
    document.removeEventListener("visibilitychange", update);
    window.removeEventListener("focus", refresh);
    window.removeEventListener("pagehide", pause);
    window.removeEventListener("pageshow", update);
  };
}

const displayTime = (instant: string) => instant.slice(0, 19).replace("T", " ");
const statusLine = (notice: NonNullable<ServiceGuidanceSnapshot["notice"]>) =>
  notice.kind === "announcement" ? "Service update" : notice.state === "upcoming" ? "Scheduled maintenance" : "Maintenance in progress";

export function ServiceGuidance({ surface }: { surface: GuidanceSurface }) {
  const [snapshot, setSnapshot] = useState<ServiceGuidanceSnapshot | null>(null);
  useEffect(() => watchServiceGuidance({
    visible,
    observeActivity,
    clock: () => performance.now(),
    schedule: (work, delay) => {
      const timeout = window.setTimeout(work, delay);
      return () => window.clearTimeout(timeout);
    },
    load: async (signal) => {
      const response = await fetch(`/api/service-guidance?surface=${surface}`, { cache: "no-store", credentials: "same-origin", redirect: "error", signal });
      return response.ok ? parseServiceGuidance(await response.json(), surface) : null;
    },
  }, setSnapshot), [surface]);

  const current = snapshot?.surface === surface ? snapshot : null;
  return (
    <>
      <p role="status" className="sr-only">{current?.notice ? statusLine(current.notice) : null}</p>
      <ServiceGuidanceContent snapshot={current} />
    </>
  );
}

export function ServiceGuidanceContent({ snapshot }: { snapshot: ServiceGuidanceSnapshot | null }) {
  if (!snapshot || (!snapshot.notice && !snapshot.projectGuide)) return null;
  const { notice } = snapshot;
  return (
    <div className="flex flex-col items-start gap-3">
      {notice ? (
        <aside className="flex w-full flex-col gap-1 rounded-lg border border-rule bg-field px-4 py-3" aria-label="Service notice">
          <p className="text-xs font-medium text-quiet">{statusLine(notice)}</p>
          <h2 className="font-medium text-ink [overflow-wrap:anywhere]">{notice.title}</h2>
          <p className="text-sm text-ink [overflow-wrap:anywhere]">{notice.message}</p>
          <p className="text-xs text-quiet">
            {notice.kind === "announcement" ? "Until " : <><time dateTime={notice.startsAt}>{displayTime(notice.startsAt)}</time>{" to "}</>}
            <time dateTime={notice.endsAt}>{displayTime(notice.endsAt)}</time>{" UTC"}
          </p>
        </aside>
      ) : null}
      {snapshot.projectGuide ? (
        <ButtonLink variant="quiet" size="sm" href={docsPath("getting-started")} prefetch={false}>
          Read the getting started guide
        </ButtonLink>
      ) : null}
    </div>
  );
}

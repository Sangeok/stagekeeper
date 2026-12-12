"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import type { Plan } from "@harness/shared/plans/limits.mjs";
import { Button } from "@/fsd/shared/ui/button";
import { expiryStamp, expiryText, timeLeft, type PassGroup, type ResetAction, type ResetRequest } from "../model/pass";

type Props = {
  plan: Plan;
  percent: number | null;
  resetAt: string | null;
  resetVersion: number;
  passes: PassGroup[];
  reset: ResetAction;
};

type Confirmation = Omit<ResetRequest, "passId"> & { passes: PassGroup[] };

export function ResetUsage({ plan, percent, resetAt, resetVersion, passes, reset }: Props) {
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  const total = passCount(passes);
  const canUse = percent !== null && percent > 0 && resetAt !== null && total > 0;

  function open() {
    if (!canUse) return;
    setMessage("");
    setConfirmation({ plan, percent, resetAt, resetVersion, passes });
  }

  function confirm(selection: ResetRequest) {
    startTransition(async () => {
      try {
        const result = await reset(selection);
        setMessage(result.success ? "Used 1 pass. Your automatic reset time is unchanged." : result.error);
      } catch {
        setMessage("Could not confirm the reset. Refresh to check your usage and passes.");
      }
      setConfirmation(null);
    });
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">Reset passes <span className="ml-1.5 font-mono text-xs text-quiet">{total}</span></h2>
        {percent !== null && <Button variant="mine-outline" size="sm" disabled={!canUse || pending} onClick={open}>Reset usage</Button>}
      </div>
      <p className="text-quiet">{percent === null
        ? "Your plan has unlimited runs. You can keep your passes for a limited plan."
        : "One pass resets usage to 0% across all projects. Your automatic reset time stays the same."}</p>
      {passes[0]?.expiresAt && (
        <p className="text-xs text-quiet">Next expiry · <time dateTime={passes[0].expiresAt}>{expiryStamp(passes[0].expiresAt)}</time></p>
      )}
      <p role="status" className="text-sm empty:hidden">{message}</p>
      {confirmation && <ResetDialog snapshot={confirmation} busy={pending} onCancel={() => setConfirmation(null)} onConfirm={confirm} />}
    </section>
  );
}

function passCount(passes: PassGroup[]) {
  return passes.reduce((sum, group) => sum + group.count, 0);
}

function ResetDialog({ snapshot, busy, onCancel, onConfirm }: {
  snapshot: Confirmation;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (selection: ResetRequest) => void;
}) {
  const { passes, percent, resetAt, plan, resetVersion } = snapshot;
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [now, setNow] = useState(() => Date.now());
  const [selected, setSelected] = useState<string | null>(passes.length === 1 ? passes[0].passId : null);
  const choice = passes.find(group => group.passId === selected);
  const windowEnded = Date.parse(resetAt) <= now;
  const expired = (group: PassGroup) => group.expiresAt !== null && Date.parse(group.expiresAt) <= now;
  const recommended = passes.find(group => group.expiresAt && !expired(group));
  const disabled = busy || windowEnded || !choice || expired(choice);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(timer); node.close(); };
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={title} onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-edge bg-paper p-5 text-ink backdrop:bg-ink/20 dark:backdrop:bg-ground/70">
      <form className="flex flex-col gap-5" onSubmit={event => {
        event.preventDefault();
        if (!disabled && choice) onConfirm({ passId: choice.passId, resetAt, resetVersion, percent, plan });
      }}>
        <div className="flex flex-col gap-2">
          <h2 id={title} className="text-title font-semibold">Reset usage</h2>
          <p>Reset account usage from <strong>{percent}%</strong> to <strong>0%</strong>.</p>
          <p className="text-quiet">{windowEnded
            ? "This window has ended. Close and refresh to check your usage."
            : `Usage still resets automatically in ${timeLeft(resetAt, now)}.`}</p>
        </div>
        {passes.length === 1 ? (
          <p className="border-y border-rule py-3">{expiryText(passes[0].expiresAt)} · {passes[0].count} available</p>
        ) : (
          <fieldset disabled={busy || windowEnded}>
            <legend className="mb-2 font-medium">Choose a pass · {passCount(passes)} available</legend>
            {passes.map(group => (
              <label key={group.passId} className="flex cursor-pointer items-center gap-3 border-t border-rule py-3 has-disabled:cursor-default has-disabled:text-quiet">
                <input type="radio" name="pass" checked={selected === group.passId} disabled={expired(group)}
                  onChange={() => setSelected(group.passId)} className="shrink-0 accent-mine" />
                <span className="flex flex-col items-start gap-1">
                  {group.expiresAt ? (
                    <time dateTime={group.expiresAt} className="flex flex-col gap-0.5">
                      <span>Expires {group.expiresAt.slice(0, 10)}</span>
                      <span className="font-mono text-xs text-quiet">{expiryStamp(group.expiresAt).slice(11)}</span>
                    </time>
                  ) : "No expiry"}
                  {group === recommended && <span className="rounded-full bg-field px-2 py-0.5 text-xs font-medium">Recommended</span>}
                </span>
                <span className="ml-auto shrink-0 text-xs text-quiet">{expired(group) ? "Expired" : `${group.count} available`}</span>
              </label>
            ))}
          </fieldset>
        )}
        {choice && expired(choice) && <p role="alert" className="text-risk">This pass has expired. Choose another pass or refresh.</p>}
        <div className="flex justify-end gap-2">
          <Button className="bg-paper text-ink" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="mine" disabled={disabled}>{busy ? "Resetting…" : "Use 1 pass"}</Button>
        </div>
      </form>
    </dialog>
  );
}

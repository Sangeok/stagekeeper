"use client";
import { useEffect, useRef, useState, useTransition, type ReactElement, type Ref } from "react";
import { deviceOsLabel } from "@/fsd/entities/device";
import { utcMinute } from "@/fsd/shared/lib/relative-time";
import { Button } from "@/fsd/shared/ui/button";
import { Field, Input } from "@/fsd/shared/ui/field";
import {
  afterAnswer, afterLookup, CONNECT_START, UNKNOWN_RESULT_MESSAGE,
  type ConnectAnswer, type ConnectDecision, type ConnectLookup, type ConnectStep,
} from "../model/connect-request";

type ConnectDeviceFormProps = {
  find: (code: string) => Promise<ConnectLookup>;
  decide: (code: string, decision: ConnectDecision) => Promise<ConnectAnswer>;
};

export function ConnectDeviceForm({ find, decide }: ConnectDeviceFormProps): ReactElement {
  const [current, setCurrent] = useState<ConnectStep>(CONNECT_START);
  const [pending, startTransition] = useTransition();
  const focusTarget = useRef<HTMLElement | null>(null);
  const shownStep = useRef(current.step);
  useEffect(() => {
    if (shownStep.current === current.step) return;
    shownStep.current = current.step;
    focusTarget.current?.focus();
  }, [current.step]);
  const lookUp = (code: string) => startTransition(async () => {
    try { setCurrent(afterLookup(code, await find(code))); }
    catch { setCurrent({ step: "code", error: UNKNOWN_RESULT_MESSAGE }); }
  });
  const answer = (decision: ConnectDecision) => {
    if (current.step !== "review") return;
    const review = current;
    startTransition(async () => {
      try { setCurrent(afterAnswer(review, await decide(review.code, decision))); }
      catch { setCurrent({ ...review, error: UNKNOWN_RESULT_MESSAGE }); }
    });
  };
  return <ConnectDeviceView current={current} pending={pending} onCode={lookUp} onAnswer={answer} focusRef={focusTarget} />;
}

type ConnectDeviceViewProps = {
  current: ConnectStep;
  pending: boolean;
  onCode: (code: string) => void;
  onAnswer: (decision: ConnectDecision) => void;
  focusRef?: Ref<HTMLElement | null>;
};

export function ConnectDeviceView({ current, pending, onCode, onAnswer, focusRef }: ConnectDeviceViewProps): ReactElement {
  if (current.step === "done") {
    return <p ref={focusRef as Ref<HTMLParagraphElement>} role="status" tabIndex={-1} className="text-sm">
      {current.decision === "allow" ? "Device connected. Return to your terminal." : "Request denied. Nothing was connected."}
    </p>;
  }
  if (current.step === "review") {
    const { request } = current;
    return <div className="flex flex-col gap-4">
      <p ref={focusRef as Ref<HTMLParagraphElement>} tabIndex={-1} className="text-sm">
        <strong className="font-medium">{request.name}</strong> ({deviceOsLabel(request.os)}) asked to connect to your Stagekeeper account at{" "}
        <time className="font-mono text-xs" dateTime={request.requestedAt}>{utcMinute(new Date(request.requestedAt))} UTC</time>.
      </p>
      <div className="flex gap-2">
        <Button variant="mine" disabled={pending} onClick={() => onAnswer("allow")}>Allow</Button>
        <Button disabled={pending} onClick={() => onAnswer("deny")}>Deny</Button>
      </div>
      <ConnectError message={current.error} />
    </div>;
  }
  return <form className="flex flex-col gap-4" onSubmit={(event) => {
    event.preventDefault();
    onCode(String(new FormData(event.currentTarget).get("code") ?? ""));
  }}>
    <Field label="Code from your terminal">
      <Input ref={focusRef as Ref<HTMLInputElement>} name="code" required disabled={pending} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="w-48 font-mono uppercase tracking-widest" />
    </Field>
    <div><Button variant="mine" type="submit" disabled={pending}>Continue</Button></div>
    <ConnectError message={current.error} />
  </form>;
}

function ConnectError({ message }: { message: string | null }): ReactElement | null {
  return message ? <p role="alert" className="text-sm text-risk">{message}</p> : null;
}

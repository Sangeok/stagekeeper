"use client";
import { useEffect, useRef, useState, useTransition, type ReactElement, type ReactNode, type Ref } from "react";
import { deviceOsLabel } from "@/fsd/entities/device";
import { cn } from "@/fsd/shared/lib/class-name";
import { utcMinute } from "@/fsd/shared/lib/relative-time";
import { Button } from "@/fsd/shared/ui/button";
import { Card } from "@/fsd/shared/ui/card";
import {
  afterAnswer, afterLookup, codeCharacters, CODE_LENGTH, CONNECT_START, UNKNOWN_RESULT_MESSAGE,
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
    if (pending) return;
    const moved = shownStep.current !== current.step;
    shownStep.current = current.step;
    if (moved || (current.step !== "done" && current.error)) focusTarget.current?.focus();
  }, [current, pending]);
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
    const connected = current.decision === "allow";
    return <div className="flex flex-col items-center gap-3 text-center">
      {connected ? <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-full border border-edge text-title">✓</span> : null}
      <p ref={focusRef as Ref<HTMLParagraphElement>} role="status" tabIndex={-1} className="text-lead">
        {connected ? "Device connected. Return to your terminal." : "Request denied. Nothing was connected."}
      </p>
    </div>;
  }
  if (current.step === "review") {
    const { request } = current;
    return <div className="flex flex-col gap-6">
      <Intro>Check that this request is yours, then allow it.</Intro>
      <CodeSlots code={current.code} />
      <Card className="p-5">
        <dl ref={focusRef as Ref<HTMLDListElement>} tabIndex={-1} className="flex flex-col gap-3">
          <Detail label="Device" icon={<DeviceIcon />}>{request.name}</Detail>
          <Detail label="OS" icon={<WindowIcon />}>{deviceOsLabel(request.os)}</Detail>
          <Detail label="Requested" icon={<ClockIcon />}>
            <time className="font-mono text-code" dateTime={request.requestedAt}>{utcMinute(new Date(request.requestedAt))} UTC</time>
          </Detail>
        </dl>
      </Card>
      <div className="flex flex-col gap-2">
        <Button variant="mine" disabled={pending} onClick={() => onAnswer("allow")} data-usage-action="connect" className="h-11 w-full">Allow</Button>
        <Button disabled={pending} onClick={() => onAnswer("deny")} className="h-11 w-full">Deny</Button>
      </div>
      <ConnectError message={current.error} />
      <Caution>Do not click Allow unless you started this request in your own terminal.</Caution>
    </div>;
  }
  return <form className="flex flex-col gap-6" onSubmit={(event) => {
    event.preventDefault();
    onCode(String(new FormData(event.currentTarget).get("code") ?? ""));
  }}>
    <Intro>Enter the code from your terminal to connect your computer to your Stagekeeper account.</Intro>
    <CodeInput inputRef={focusRef} disabled={pending} />
    <Button variant="mine" type="submit" disabled={pending} className="h-11 w-full">Continue</Button>
    <ConnectError message={current.error} />
    <Caution>Only enter a code shown in your own terminal.</Caution>
  </form>;
}

function Intro({ children }: { children: ReactNode }): ReactElement {
  return <p className="text-center text-lead text-balance">{children}</p>;
}

function CodeInput({ inputRef, disabled }: { inputRef?: Ref<HTMLElement | null>; disabled: boolean }): ReactElement {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  return <label className="relative block">
    <span className="sr-only">Code from your terminal</span>
    <input
      ref={inputRef as Ref<HTMLInputElement>}
      name="code"
      value={value}
      required
      disabled={disabled}
      onChange={(event) => setValue(codeCharacters(event.target.value))}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      autoComplete="off"
      autoCapitalize="characters"
      spellCheck={false}
      className="absolute inset-0 size-full cursor-text text-title opacity-0"
    />
    <CodeSlots code={value} active={focused ? Math.min(value.length, CODE_LENGTH - 1) : null} dim={disabled} hidden />
  </label>;
}

function CodeSlots({ code, active = null, dim = false, hidden = false }: { code: string; active?: number | null; dim?: boolean; hidden?: boolean }): ReactElement {
  const characters = codeCharacters(code);
  const slot = (index: number) => (
    <span
      key={index}
      className={cn(
        "flex aspect-square max-w-14 flex-1 items-center justify-center rounded-md border bg-field font-mono text-title sm:text-heading sm:font-normal",
        index === active ? "border-mine outline outline-mine" : "border-edge",
        dim && "opacity-50",
      )}
    >
      {characters[index] ?? ""}
    </span>
  );
  return <span aria-hidden={hidden || undefined} className="flex items-center justify-center gap-1.5 sm:gap-2">
    {[0, 1, 2, 3].map(slot)}
    <span className="h-px w-3 shrink-0 bg-edge sm:w-4" />
    {[4, 5, 6, 7].map(slot)}
  </span>;
}

function Detail({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }): ReactElement {
  return <div className="flex items-start gap-3">
    <dt className="sr-only">{label}</dt>
    <span aria-hidden="true" className="mt-px shrink-0 text-quiet">{icon}</span>
    <dd className="min-w-0 text-lead break-words">{children}</dd>
  </div>;
}

function Caution({ children }: { children: ReactNode }): ReactElement {
  return <p className="flex items-start gap-2 text-sm text-quiet">
    <span aria-hidden="true" className="mt-0.5 shrink-0"><InfoIcon /></span>
    <span>{children}</span>
  </p>;
}

function ConnectError({ message }: { message: string | null }): ReactElement | null {
  return message ? <p role="alert" className="text-center text-sm text-risk">{message}</p> : null;
}

function Icon({ children, size = 20 }: { children: ReactNode; size?: number }): ReactElement {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">{children}</svg>;
}

function DeviceIcon(): ReactElement {
  return <Icon><rect x="4" y="5" width="16" height="11" rx="1.5" /><path d="M2 19h20" /></Icon>;
}

function WindowIcon(): ReactElement {
  return <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18" /></Icon>;
}

function ClockIcon(): ReactElement {
  return <Icon><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon>;
}

function InfoIcon(): ReactElement {
  return <Icon size={16}><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" /></Icon>;
}

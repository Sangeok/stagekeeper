import Link from "next/link";

import { SiteFooter } from "@/fsd/widgets/site-footer";
import { SiteHeader } from "@/fsd/widgets/site-header";
import { statusLabel } from "@/fsd/entities/board-item";
import { ACCEPTANCE_CHECK_LABELS, gateActionLabel, gateActionHint, nodeLabel } from "@/fsd/entities/pipeline";
import { PROJECT_TABS } from "@/fsd/shared/routes/project";
import { cn } from "@/fsd/shared/lib/class-name";
import { accountPath } from "@/fsd/shared/routes/account";
import { docsPath } from "@/fsd/shared/routes/docs";
import { projectsPath } from "@/fsd/shared/routes/projects";
import { ButtonLink, buttonClass } from "@/fsd/shared/ui/button";
import { cardClass } from "@/fsd/shared/ui/card";
import { Chip } from "@/fsd/shared/ui/chip";
import { StepRail, type StepRailStep } from "@/fsd/shared/ui/step-rail";

import { HEADLINE, LANDING_INTRO } from "../model/landing-copy";
import { LandingClips } from "./landing-clips";

const CYCLE: StepRailStep[] = [
  { key: "proposed", label: "Proposed" },
  { key: "plan-requested", label: "Plan requested", you: true },
  { key: "plan", label: "Plan" },
  { key: "verified", label: "Verified" },
  { key: "approved", label: "Approved", you: true },
  { key: "implemented", label: "Implemented" },
  { key: "accepted", label: "Accepted" },
];

const STEPS = ["plan", "implement", "accept"];

const GATE_SETUPS: { title: string; plans: string; gates: string[]; body: string }[] = [
  {
    title: "Two gates",
    plans: "Default on every plan",
    gates: ["before-plan", "before-implement"],
    body: "The pipeline waits for you before planning and before implementation.",
  },
  {
    title: "One gate",
    plans: "Pro and Max",
    gates: ["before-implement"],
    body: "Planning starts without you. You read the plan and approve before code changes.",
  },
  {
    title: "No gates",
    plans: "Pro and Max",
    gates: [],
    body: "Planning and implementation start without your approval. Acceptance still runs.",
  },
];

const ACCEPTANCE_CHECK_MEANINGS: Readonly<Record<string, string>> = {
  1: "The changed files match the plan's list.",
  2: "The change matches the plan's implementation sketch.",
  3: "The verify command runs again and passes.",
  4: "The backlog entry is gone.",
  5: "The report record points to a committed file.",
};

const START_REQUIREMENT = "Connect a GitHub repository and install the Claude Code plugin to start.";

type SignInProps = { signedIn: boolean; signInAction: () => Promise<void>; restricted?: boolean };

export function LandingPage({ signedIn, signInAction, restricted = false }: SignInProps) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader width="marketing">
        {signedIn ? (
          <Link href={restricted ? accountPath() : projectsPath()} className="text-sm text-quiet hover:text-ink">
            {restricted ? "Open account" : "Open projects"}
          </Link>
        ) : (
          <form action={signInAction} data-usage-action="sign_in">
            <button type="submit" className="text-sm text-quiet hover:text-ink">
              Sign in
            </button>
          </form>
        )}
      </SiteHeader>

      <main className="mx-auto w-full max-w-marketing px-4 pb-16 md:px-6">
        <section className="grid items-start gap-10 py-16 md:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] md:gap-14 md:py-[88px]">
          <div>
            <p className="mb-4 text-sm font-medium text-quiet">A pipeline for Claude Code</p>
            <h1 className="text-display-hero text-balance">
              {HEADLINE.agents}
              <br />
              <span className="text-mine">{HEADLINE.you}</span>
            </h1>
            <p className="mt-[22px] max-w-[52ch] text-title text-quiet">
              {LANDING_INTRO}
            </p>
            <StartActions signedIn={signedIn} signInAction={signInAction} restricted={restricted} className="mt-[30px]" />
            <p className="mt-3 max-w-[52ch] text-xs leading-5 text-quiet">{START_REQUIREMENT}</p>
          </div>
          <div className="min-w-0">
            <InboxDemo />
            <p className="mt-2.5 text-center text-xs leading-5 text-quiet">Example: a verified plan awaiting approval on Pro or Max.</p>
          </div>
        </section>

        <section className="border-t border-rule py-11">
          <h2 className="mb-[22px] text-caption uppercase text-quiet">In the product</h2>
          <LandingClips />
        </section>

        <section className="border-t border-rule py-11">
          <h2 className="mb-[22px] text-caption uppercase text-quiet">An example workflow</h2>
          <StepRail steps={CYCLE} label="An example workflow" />
          <p className="mt-[26px] max-w-[80ch] text-sm text-quiet">Verified is an independent plan verification, on Pro and Max. Accepted is the acceptance record.</p>
        </section>

        <section className="border-t border-rule py-11">
          <h2 className="mb-2 text-caption uppercase text-quiet">Where the pipeline waits</h2>
          <p className="max-w-[80ch] text-lead">A gate is a place where the pipeline waits for your approval. Two gates are the default, not a requirement.</p>
          <p className="mt-2 max-w-[80ch] text-sm text-quiet">Free uses a fixed pipeline. Pro and Max let you change steps and gates.</p>
          <div className="mt-[22px] grid gap-4 md:grid-cols-3">
            {GATE_SETUPS.map((setup) => (
              <div key={setup.title} className="flex min-w-0 flex-col gap-3 rounded-[10px] border border-rule bg-ground p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h3 className="text-title font-semibold">{setup.title}</h3>
                  <span className="text-xs text-quiet">{setup.plans}</span>
                </div>
                <ol className="flex flex-col gap-1.5">
                  {STEPS.map((step) => (
                    <li key={step} className="flex flex-col gap-1.5">
                      {setup.gates.includes(`before-${step}`) ? (
                        <span className="flex items-center gap-2 text-xs font-medium text-mine">
                          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-mine" />
                          You: {gateActionLabel(`before-${step}`)}
                        </span>
                      ) : null}
                      <span className="rounded-md bg-field px-2.5 py-1.5 font-mono text-xs">{nodeLabel(step)}</span>
                    </li>
                  ))}
                </ol>
                <p className="text-sm text-quiet">{setup.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="grid gap-8 border-t border-rule py-11 md:grid-cols-2 md:gap-14">
          <div>
            <h2 className="mb-2 text-title font-semibold">Acceptance is always required.</h2>
            <p className="max-w-[48ch] text-sm text-quiet">Removing gates does not remove acceptance. The session reproduces five checks and records the result. A failed check waits for you.</p>
            <ol className="mt-4 flex flex-col gap-2.5">
              {Object.entries(ACCEPTANCE_CHECK_LABELS).map(([number, name]) => (
                <li key={number} className="flex items-baseline gap-3 text-sm">
                  <span aria-hidden="true" className="font-mono text-xs text-quiet">{number}</span>
                  <span>
                    <span className="font-medium">{name}</span>
                    <span className="block text-quiet">{ACCEPTANCE_CHECK_MEANINGS[number]}</span>
                  </span>
                </li>
              ))}
            </ol>
            <Link href={`${docsPath("automation")}#acceptance-retry-example`} className="mt-4 inline-block text-sm font-medium text-quiet hover:text-ink">
              See an acceptance retry example <span aria-hidden="true">→</span>
            </Link>
          </div>
          <div>
            <h2 className="mb-2 text-title font-semibold">Keep the session running.</h2>
            <p className="max-w-[48ch] text-sm text-quiet">
              <span className="font-mono text-ink">/harness:watch</span> watches for the next available work and lets your Claude Code session continue through steps that do not need you. It does not open gates or push commits for you.
            </p>
            <p className="mt-3 max-w-[48ch] text-sm text-quiet">The session waits at a gate and at a failed check. An item waiting at a gate does not block other ready work.</p>
            <p className="mt-3 max-w-[48ch] text-sm text-quiet">Pro and Max add a background runner.</p>
            <Link href={docsPath("automation")} className="mt-4 inline-block text-sm font-medium text-quiet hover:text-ink">
              Automate your Stagekeeper backlog with Claude Code <span aria-hidden="true">→</span>
            </Link>
          </div>
        </section>

        <section className="border-t border-rule pt-11">
          <h2 className="max-w-[36ch] text-heading">{START_REQUIREMENT}</h2>
          <StartActions signedIn={signedIn} signInAction={signInAction} restricted={restricted} className="mt-[22px]" />
        </section>

      </main>
      <SiteFooter width="marketing" />
    </div>
  );
}

function StartActions({ signedIn, signInAction, restricted, className }: SignInProps & { className: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-5 gap-y-3", className)}>
      {signedIn ? (
        <ButtonLink variant="mine" href={restricted ? accountPath() : projectsPath()} className="px-4 py-[9px] text-lead">
          {restricted ? "Open account" : "Open projects"}
        </ButtonLink>
      ) : (
        <form action={signInAction} data-usage-action="sign_in">
          <button type="submit" className={buttonClass("mine", "md", "px-4 py-[9px] text-lead")}>
            Continue with GitHub
          </button>
        </form>
      )}
      <ButtonLink href={docsPath("getting-started")} className="px-4 py-[9px] text-lead">
        View setup guide
      </ButtonLink>
    </div>
  );
}

function InboxDemo() {
  return (
    <div aria-hidden="true" className="overflow-hidden rounded-[10px] border border-rule bg-ground md:mt-1.5">
      <div className="h-0.5 bg-mine" />
      <div className="flex gap-[18px] overflow-x-auto overflow-y-hidden border-b border-rule px-4 pt-2.5 text-sm whitespace-nowrap text-quiet">
        {PROJECT_TABS.map((tab) =>
          tab.id === "inbox" ? (
            <span key={tab.id} className="inline-flex shrink-0 items-center gap-1.5 border-b-2 border-ink pb-2 font-medium text-ink">
              {tab.label} <span className="rounded-full bg-mine px-1.5 font-mono text-xs text-on-mine">1</span>
            </span>
          ) : (
            <span key={tab.id} className="shrink-0 pb-2">
              {tab.label}
            </span>
          ),
        )}
      </div>
      <div className="flex flex-col gap-3.5 px-4 pt-5 pb-4">
        <p className="text-heading text-mine">Waiting on you</p>
        <div className={cardClass({ decision: true, className: "gap-2.5 px-4 pt-4 pb-3.5" })}>
          <div>
            <p className="font-mono text-xs text-quiet">ITEM-01 · README.md</p>
            <p className="text-lead font-medium">Add an install section to the README</p>
            <p className="text-xs text-quiet">
              <b className="font-medium text-ink">{statusLabel("in_review")}</b> · dev submitted a plan 3 days ago
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-md bg-field px-2.5 py-2 text-xs">
            <Chip tone="record">Verified</Chip>
            <span className="font-mono">docs/plans/ITEM-01.md</span>
            <span className="font-mono text-quiet">669476a</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
            <span className={buttonClass("mine")}>{gateActionLabel("before-implement")}</span>
            <span className={buttonClass("quiet")}>Read the plan ↗</span>
          </div>
          <p className="text-xs text-quiet">{gateActionHint("before-implement")}</p>
        </div>
      </div>
    </div>
  );
}

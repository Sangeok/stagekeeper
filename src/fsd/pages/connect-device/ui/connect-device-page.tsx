import Image from "next/image";
import Link from "next/link";
import type { ReactElement } from "react";
import { ConnectDeviceForm, type ConnectAnswer, type ConnectDecision, type ConnectLookup } from "@/fsd/features/connect-device";
import { projectsPath } from "@/fsd/shared/routes/projects";
import { Monogram } from "@/fsd/shared/ui/monogram";

type Props = {
  login: string;
  find: (code: string) => Promise<ConnectLookup>;
  decide: (code: string, decision: ConnectDecision) => Promise<ConnectAnswer>;
};

export function ConnectDevicePage({ login, find, decide }: Props): ReactElement {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-5 py-14">
      <div className="flex w-full max-w-connect flex-col gap-8">
        <div className="flex flex-col items-center gap-6 text-center">
          <div className="flex items-center gap-3">
            <Link href={projectsPath()} aria-label="Stagekeeper" className="shrink-0 rounded-2xl">
              <Monogram size={80} radius={16} />
            </Link>
            <span aria-hidden="true" className="text-quiet">
              <svg viewBox="0 0 24 24" width={24} height={24} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"><path d="M7 8l-4 4 4 4" /><path d="M17 8l4 4-4 4" /><path d="M3 12h18" /></svg>
            </span>
            <Image src={`https://github.com/${encodeURIComponent(login)}.png?size=160`} alt="" width={80} height={80} unoptimized className="size-20 shrink-0 rounded-full border border-rule bg-field" />
          </div>
          <p className="-mt-3 text-sm text-quiet">Signed in as <span className="font-mono text-ink">{login}</span></p>
          <h1 className="text-display text-balance">Connect a device</h1>
        </div>
        <ConnectDeviceForm find={find} decide={decide} />
      </div>
    </main>
  );
}

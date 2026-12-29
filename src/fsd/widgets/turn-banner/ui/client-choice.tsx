"use client";

import { createContext, useContext, useState, type ReactElement, type ReactNode } from "react";
import type { RuntimeClient } from "../model/next-step";

type ClientChoiceValue = {
  selected: RuntimeClient | null;
  select: (client: RuntimeClient) => void;
};

const ClientChoiceContext = createContext<ClientChoiceValue | null>(null);

export function useClientChoice(runnerClient: RuntimeClient | undefined): { client: RuntimeClient; select: ClientChoiceValue["select"] } {
  const value = useContext(ClientChoiceContext);
  if (value === null) throw new Error("useClientChoice must be used inside <ClientChoice>");
  return { client: value.selected ?? runnerClient ?? "claude", select: value.select };
}

export function ClientChoice({ slug, children }: { slug: string; children?: ReactNode }): ReactElement {
  return <ProjectClientChoice key={slug}>{children}</ProjectClientChoice>;
}

function ProjectClientChoice({ children }: { children: ReactNode }): ReactElement {
  const [selected, select] = useState<RuntimeClient | null>(null);
  return <ClientChoiceContext.Provider value={{ selected, select }}>{children}</ClientChoiceContext.Provider>;
}

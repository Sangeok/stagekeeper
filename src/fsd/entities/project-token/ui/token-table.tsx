import type { ReactElement, ReactNode } from "react";
import { isTokenActive } from "@harness/app-core/tokens/validity.mjs";
import { cn } from "@/fsd/shared/lib/class-name";
import { Table, Td, Th, Tr } from "@/fsd/shared/ui/table";
import type { TokenRow } from "../model/token-row";
import { TokenUsage } from "./token-usage";
import { TokenStatus, TokenExpiry } from "./token-status";

type SessionApprovalsAction = (formData: FormData) => Promise<void>;

type Props = {
  tokens: readonly TokenRow[];
  at: Date;
  empty: string;
  headingLevel: 2 | 3;
  approvals: "switch" | "hidden";
  setSessionApprovals: SessionApprovalsAction;
  renderName: (row: TokenRow) => ReactNode;
  renderRevoke: (row: TokenRow) => ReactNode;
};

const day = (date: Date): string => date.toISOString().slice(0, 10);

export function TokenTable({ tokens, at, empty, headingLevel, approvals, setSessionApprovals, renderName, renderRevoke }: Props): ReactElement {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const showApprovals = approvals === "switch";
  const columns = showApprovals ? 8 : 7;
  return <div className="flex flex-col gap-4">
    {[true, false].map((active) => {
      const rows = tokens.filter((token) => isTokenActive(token, at) === active);
      return <section key={String(active)} className="flex flex-col gap-2">
        <Heading className="text-sm font-medium">{active ? "Active tokens" : "Ended tokens"}</Heading>
        <Table>
          <thead><tr><Th>Token name</Th><Th>Issued</Th><Th>Last used</Th><Th>Expires</Th><Th>Status</Th>{showApprovals ? <Th>Session approvals</Th> : null}<Th>Reference</Th><Th /></tr></thead>
          <tbody>
            {rows.length === 0 ? <Tr><Td colSpan={columns} className="text-quiet">{active ? tokens.length === 0 ? empty : "No active tokens." : "No ended tokens."}</Td></Tr> : null}
            {rows.map((token) => <Tr key={token.id} className={!active ? "text-quiet" : undefined}>
              <Td>{renderName(token)}</Td>
              <Td className="font-mono text-xs">{day(token.createdAt)}</Td>
              <Td><TokenUsage lastUsedAt={token.lastUsedAt} usageTrackingStartedAt={token.usageTrackingStartedAt} /></Td>
              <Td><TokenExpiry expiresAt={token.expiresAt} /></Td>
              <Td><TokenStatus revokedAt={token.revokedAt} expiresAt={token.expiresAt} at={at} />{token.revokedAt ? ` ${day(token.revokedAt)}` : null}</Td>
              {showApprovals ? <Td>{active ? <SessionApprovalsSwitch token={token} action={setSessionApprovals} /> : null}</Td> : null}
              <Td className="font-mono text-xs text-quiet">user:{token.id}</Td>
              <Td className="text-right">{token.revokedAt ? null : renderRevoke(token)}</Td>
            </Tr>)}
          </tbody>
        </Table>
      </section>;
    })}
  </div>;
}

function SessionApprovalsSwitch({ token, action }: { token: TokenRow; action: SessionApprovalsAction }): ReactElement {
  const on = token.sessionApprovals;
  return <form action={action}>
    <input type="hidden" name="tokenId" value={token.id} />
    <input type="hidden" name="enabled" value={String(!on)} />
    <button type="submit" role="switch" aria-checked={on} aria-label={`Session approvals for ${token.label}`} className="inline-flex items-center gap-2 text-xs">
      <span aria-hidden="true" className={cn("relative h-4 w-7 rounded-full border transition-colors", on ? "border-mine bg-mine" : "border-edge bg-field")}>
        <span className={cn("absolute top-px size-3 rounded-full bg-paper transition-[left]", on ? "left-[13px]" : "left-px")} />
      </span>
      <span>{on ? "On" : "Off"}</span>
    </button>
  </form>;
}

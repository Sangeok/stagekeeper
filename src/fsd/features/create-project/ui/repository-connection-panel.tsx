"use client";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Button, ButtonLink } from "@/fsd/shared/ui/button";
import type { ConnectionView, QueryState, RepositoryConnectionOperation } from "../model/github-connection-state";

type Props = { connection: ConnectionView; query: QueryState; operation: RepositoryConnectionOperation; message: string | null; canRetry: boolean;
  restoredDraftId?: string | null;
  authorize: () => void; manage: () => void; disconnect: (revision: number) => void; retry: () => void; loadMore: () => void; paste: () => void };

export function connectionStatusText({ operation, query, message }: Pick<Props, "operation" | "query" | "message">): string {
  if (operation === "opening") return "Opening repository connection…";
  if (operation === "disconnecting") return "Disconnecting repository list…";
  if (query.status === "loading") return "Loading repositories…";
  if (query.message) return query.message;
  if (message) return message;
  return query.status === "empty" ? "No repositories loaded. Check access on GitHub or paste a URL." : "";
}

export function RepositoryConnectionPanel({ connection, query, operation, message, canRetry, restoredDraftId, authorize, manage, disconnect, retry, loadMore, paste }: Props): ReactElement | null {
  const busy = operation !== "idle";
  const [consent, setConsent] = useState(false);
  const [disconnectRevision, setDisconnectRevision] = useState<number | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (restoredDraftId) status.current?.focus(); }, [restoredDraftId]);
  if (!connection.available && connection.status === "not-connected" && !message) return null;
  return <section aria-label="Repository list connection" className="flex flex-col gap-2 rounded-lg border border-rule p-3">
    {connection.available && connection.status !== "connected" ? <>
      <Button size="sm" className="self-start" disabled={busy} onClick={() => setConsent(true)}>
        {connection.status === "reauth-required" ? "Reconnect repository list" : "Connect private repositories"}
      </Button>
      {consent ? <div className="flex flex-col gap-2 text-sm">
        <p>Read repository names, owners and default branches. No code access. Choose which repositories to allow on GitHub.</p>
        <p>You can paste a repository URL without connecting.</p>
        <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={authorize}>Continue to GitHub</Button>
          <Button size="sm" disabled={busy} onClick={() => setConsent(false)}>Cancel</Button></div>
      </div> : null}
    </> : null}
    {connection.status !== "not-connected" ? <div className="flex flex-wrap gap-2">
      {connection.available && connection.status === "connected" ? <Button size="sm" disabled={busy} onClick={manage}>Manage repository access</Button> : null}
      <Button size="sm" disabled={busy || connection.revision === null} onClick={() => setDisconnectRevision(connection.revision)}>Disconnect repository list</Button>
    </div> : null}
    {disconnectRevision !== null ? <div className="text-sm"><p>Disconnect this repository list? Existing projects will stay as they are.</p>
      <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => { disconnect(disconnectRevision); setDisconnectRevision(null); }}>Confirm list disconnect</Button>
        <Button size="sm" disabled={busy} onClick={() => setDisconnectRevision(null)}>Cancel disconnect</Button></div></div> : null}
    <p ref={status} tabIndex={-1} role="status" aria-live="polite" className="text-xs text-quiet">{connectionStatusText({ operation, query, message })}</p>
    {!connection.available && connection.status === "not-connected" && message ? <ButtonLink size="sm" href="/login" className="self-start">Sign in again</ButtonLink> : null}
    {query.unsupportedCount ? <p className="text-xs text-quiet">{query.unsupportedCount} archived or unsupported repositories were omitted.</p> : null}
    {connection.available && connection.status === "connected" ? <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy || query.status === "loading" || !canRetry} onClick={retry}>Reload repository list</Button>
      {query.nextCursor ? <Button size="sm" disabled={busy || query.status === "loading" || !canRetry} onClick={loadMore}>Load more</Button> : null}
      <Button size="sm" onClick={paste}>Paste a repository URL</Button>
    </div> : null}
  </section>;
}

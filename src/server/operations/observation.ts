import type { LocalOperationsTarget } from "./environment";
import { mcpObservation, type McpObservation, type McpOutcome } from "./mcp-outcome";

const operationAreas = ["connect", "device", "projects", "runner", "runbook", "templates", "mcp", "mcp_owner", "github", "polar", "maintenance"] as const;
export type OperationArea = typeof operationAreas[number];
const latencyCeilings = [50, 100, 250, 500, 1000, 2000, 5000, 10000, 30000] as const;
type Outcome = "exception" | "server_error" | "denied" | "limited" | "invalid" | "tool_limited" | "tool_rejected" | "unclassified" | "ok";
type PluginVersion = "0.6.33" | "0.6.34" | "0.6.35" | "other" | "unknown" | "none";

export type OperationSample = {
  area: OperationArea;
  outcome: Outcome;
  ceilingMs: typeof latencyCeilings[number] | -1;
  pluginVersion: PluginVersion;
  elapsedMs: number;
  endedAt: Date;
};

function classify(status: number, isMcp: boolean, mcpOutcome?: McpOutcome): Outcome {
  if (status >= 500 && status <= 599) return "server_error";
  if (status === 401 || status === 403) return "denied";
  if (status === 429) return "limited";
  if (status >= 400 && status <= 499) return "invalid";
  if (isMcp) return status >= 200 && status <= 299 ? mcpOutcome ?? "unclassified" : "unclassified";
  return "ok";
}

function pluginVersionCandidate(area: OperationArea, request: Request): PluginVersion {
  if (area !== "runner" && area !== "mcp" && area !== "mcp_owner") return "none";
  const header = request.headers.get("x-stagekeeper-plugin-version");
  if (header === "0.6.33" || header === "0.6.34" || header === "0.6.35") return header;
  return header && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(header) ? "other" : "unknown";
}

function matchesNormalizedLoopback(request: Request, requestOrigin: string, configuredOrigin: string): boolean {
  const configured = new URL(configuredOrigin);
  if (configured.protocol !== "http:" || (configured.hostname !== "127.0.0.1" && configured.hostname !== "[::1]")
    || requestOrigin !== `http://localhost:${configured.port}` || !("nextUrl" in request)) return false;
  const nextUrl = request.nextUrl;
  return typeof nextUrl === "object" && nextUrl !== null && "origin" in nextUrl && nextUrl.origin === requestOrigin;
}

type MatchedTarget = { target: LocalOperationsTarget; verifyFrameworkHost: boolean };
type Handler = () => Response | Promise<Response>;

export function createOperationObserver(deps: {
  target: () => LocalOperationsTarget | null;
  monotonic: () => number;
  now: () => Date;
  afterResponse: (callback: () => Promise<void>) => void;
  frameworkHost?: () => Promise<string | null>;
  recordAndCheck: (target: LocalOperationsTarget, sample: OperationSample) => Promise<void>;
}) {
  function matchingTarget(area: OperationArea, request: Request): MatchedTarget | null {
    try {
      const target = deps.target();
      if (!target || !operationAreas.includes(area) || request.headers.get("host") !== target.host) return null;
      const requestOrigin = new URL(request.url).origin;
      if (requestOrigin === target.origin) return { target, verifyFrameworkHost: false };
      if (deps.frameworkHost && matchesNormalizedLoopback(request, requestOrigin, target.origin)) {
        return { target, verifyFrameworkHost: true };
      }
    } catch {
      return null;
    }
    return null;
  }

  function schedule(
    { target, verifyFrameworkHost }: MatchedTarget, area: OperationArea, request: Request, startedAt: number,
    status: number | undefined, observation: McpObservation | null,
  ) {
    try {
      const elapsedMs = Math.max(0, Math.ceil(deps.monotonic() - startedAt));
      const endedAt = deps.now();
      const ceilingMs = latencyCeilings.find(ceiling => elapsedMs <= ceiling) ?? -1;
      const versionCandidate = pluginVersionCandidate(area, request);
      deps.afterResponse(async () => {
        try {
          if (verifyFrameworkHost && await deps.frameworkHost?.() !== target.host) return;
          const outcome = status === undefined ? "exception" : classify(status, observation !== null, observation?.outcome);
          const reportsVersion = outcome === "ok" || outcome === "tool_limited" || outcome === "tool_rejected";
          const pluginVersion = reportsVersion ? versionCandidate : "none";
          await deps.recordAndCheck(target, { area, outcome, ceilingMs, pluginVersion, elapsedMs, endedAt });
        } catch {
          return;
        }
      });
    } catch {
      return;
    }
  }

  return async function observeOperation(area: OperationArea, request: Request, run: Handler): Promise<Response> {
    const target = matchingTarget(area, request);
    if (!target) return run();

    const observation: McpObservation | null = area === "mcp" || area === "mcp_owner" ? {} : null;
    const startedAt = deps.monotonic();
    let status: number | undefined;
    try {
      const response = await (observation ? mcpObservation.run(observation, run) : run());
      status = response.status;
      return response;
    } finally {
      schedule(target, area, request, startedAt, status, observation);
    }
  };
}

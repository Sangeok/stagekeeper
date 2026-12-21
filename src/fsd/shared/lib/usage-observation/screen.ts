import { accountPath } from "../../routes/account";
import { billingPath } from "../../routes/billing";
import { connectPath, devicesPath } from "../../routes/devices";
import { DOCS_PATHS } from "../../routes/docs";
import { PROJECT_TABS } from "../../routes/project";
import { newProjectPath, projectsPath } from "../../routes/projects";
import { sitePath } from "../../routes/site";

export type UsageScreen = "home" | "docs" | "pricing" | "login" | "connect" | "devices" | "projects"
  | "new_project" | "board" | "backlog" | "pipeline" | "inbox" | "history" | "billing" | "settings";
export type UsageReferrer = "direct" | "internal" | "search" | "github" | "other";

const knownScreens = new Map<string, UsageScreen>([
  ["/", "home"],
  ...Object.values(DOCS_PATHS).map((path): [string, UsageScreen] => [path, "docs"]),
  [sitePath("pricing"), "pricing"],
  ["/login", "login"],
  [connectPath(), "connect"],
  [devicesPath(), "devices"],
  [projectsPath(), "projects"],
  [newProjectPath(), "new_project"],
  [billingPath(), "billing"],
  [accountPath(), "settings"],
]);

export function classifyUsageScreen(pathname: string | null): UsageScreen | null {
  if (pathname === null) return null;
  const path = pathname === "/" ? pathname : pathname.replace(/\/$/, "");
  const known = knownScreens.get(path);
  if (known) return known;
  const project = /^\/p\/[^/]+(\/.*)?$/.exec(path);
  if (!project) return null;
  const segment = project[1] ?? "";
  if (/^\/items\/[^/]+$/.test(segment)) return "board";
  return PROJECT_TABS.find((tab) => tab.segment === segment)?.id ?? null;
}

const searchHosts = /^(?:www\.)?(?:google\.(?:com|cat|[a-z]{2}|(?:co|com)\.[a-z]{2})|bing\.com|duckduckgo\.com|search\.yahoo\.com|search\.brave\.com|ecosia\.org|baidu\.com|yandex\.(?:com|ru))$/;

export function classifyUsageReferrer(referrer: string, origin: string): UsageReferrer {
  if (!referrer) return "direct";
  try {
    const url = new URL(referrer);
    if (url.origin === origin) return "internal";
    if (url.protocol !== "https:" && url.protocol !== "http:") return "other";
    if (url.hostname === "github.com" || url.hostname === "www.github.com") return "github";
    return searchHosts.test(url.hostname) ? "search" : "other";
  } catch {
    return "other";
  }
}

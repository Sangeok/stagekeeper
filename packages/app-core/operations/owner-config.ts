type Environment = Readonly<Record<string, string | undefined>>;

export function productionOwnerConfiguration(env: Environment): { githubId: number; authentication: "github" | "totp" } | null {
  const { ADMIN_REALM, VERCEL_ENV, ADMIN_SERVICE_ORIGIN, ADMIN_OWNER_GITHUB_ID, ADMIN_OWNER_AUTH } = env;
  if (ADMIN_REALM !== "production" || VERCEL_ENV !== "production" || ADMIN_SERVICE_ORIGIN !== "https://stagekeeper.dev"
    || !/^[1-9]\d{0,9}$/.test(ADMIN_OWNER_GITHUB_ID ?? "")
    || Number(ADMIN_OWNER_GITHUB_ID) > 2147483647
    || ADMIN_OWNER_AUTH !== "github" && ADMIN_OWNER_AUTH !== "totp") return null;
  return { githubId: Number(ADMIN_OWNER_GITHUB_ID), authentication: ADMIN_OWNER_AUTH };
}

export function productionOwnerDatabase(env: Environment) {
  if (!productionOwnerConfiguration(env) || !env.DATABASE_URL) return null;
  const url = URL.parse(env.DATABASE_URL);
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || url.hash) return null;
  const overrides = ["host", "hostaddr", "service", "servicefile", "port", "dbname", "database"];
  if ([...url.searchParams.keys()].some(key => overrides.includes(key.toLowerCase()))) return null;
  try {
    const name = decodeURIComponent(url.pathname.slice(1));
    return name && !/[\/\\\x00]/.test(name) ? name : null;
  } catch {
    return null;
  }
}

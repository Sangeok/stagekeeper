const syntheticDatabases = new Set(["stagekeeper_test_suite", "stagekeeper_test_ci", "stagekeeper_test_members"]);
const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const loopbackOrigin = /^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}$/;
const connectionOverrides = new Set(["host", "hostaddr", "service", "servicefile", "port", "dbname", "database"]);

export function localUsageTarget(env: Readonly<Record<string, string | undefined>>) {
  const origin = env.ADMIN_SERVICE_ORIGIN;
  if (env.STAGEKEEPER_LOCAL_USAGE !== "1" || env.ADMIN_REALM !== "local"
    || (env.VERCEL_ENV && env.VERCEL_ENV !== "local") || !origin || !loopbackOrigin.test(origin)
    || !env.DATABASE_URL) return null;

  try {
    const service = new URL(origin);
    const url = new URL(env.DATABASE_URL);
    if (service.origin !== origin) return null;
    const database = decodeURIComponent(url.pathname.slice(1));
    if ((url.protocol !== "postgres:" && url.protocol !== "postgresql:") || !loopbackHosts.has(url.hostname.toLowerCase())
      || !syntheticDatabases.has(database) || url.hash
      || [...url.searchParams.keys()].some(key => connectionOverrides.has(key.toLowerCase()))) return null;
    return { database, origin, host: service.host };
  } catch {
    return null;
  }
}

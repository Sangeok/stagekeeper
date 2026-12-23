const databaseNames = new Set(["stagekeeper_test_suite", "stagekeeper_test_members", "stagekeeper_test_ci"]);
const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
const loopbackOrigin = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):[1-9]\d{0,4}$/;

export function localOperationsTarget(env: NodeJS.ProcessEnv) {
  const origin = env.ADMIN_SERVICE_ORIGIN;
  const databaseUrl = env.DATABASE_URL;
  if (env.STAGEKEEPER_LOCAL_OPERATIONS !== "1" || env.ADMIN_REALM !== "local"
    || env.VERCEL === "1" || (env.VERCEL_ENV && env.VERCEL_ENV !== "local")
    || !origin || !loopbackOrigin.test(origin) || !databaseUrl || /[?#]/.test(databaseUrl)) return null;

  try {
    const service = new URL(origin);
    const connection = new URL(databaseUrl);
    const database = connection.pathname.slice(1);
    if (service.origin !== origin || !["postgresql:", "postgres:"].includes(connection.protocol)
      || !loopbackHosts.has(connection.hostname) || !databaseNames.has(database) || connection.port === "0")
      return null;
    return { origin, host: service.host, database, port: Number(connection.port || 5432) };
  } catch {
    return null;
  }
}

export type LocalOperationsTarget = NonNullable<ReturnType<typeof localOperationsTarget>>;

export function localOperationsEnabled(env: NodeJS.ProcessEnv): boolean {
  return localOperationsTarget(env) !== null;
}

const LOCAL_DEV_URL = "http://localhost:3000";

export function siteUrl(): URL {
  return new URL(process.env.HARNESS_PUBLIC_URL ?? LOCAL_DEV_URL);
}

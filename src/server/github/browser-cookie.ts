export function browserCookie(site: URL): { name: string; secure: boolean } {
  const secure = site.protocol === "https:";
  return { name: secure ? "__Host-stagekeeper-github" : "stagekeeper-github", secure };
}

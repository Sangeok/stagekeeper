import "server-only";
import { cookies } from "next/headers";
import { browserCookie } from "@/server/github/api";
import { siteUrl } from "@/server/public-url";
import { listPublicRepos, loadRepositoryConnection } from "@/server/github/api.server";
import type { PickerInitialState, PublicRepository } from "../model/github-connection-state";

export async function loadRepositoryPickerState(userId: string, login: string): Promise<{ picker: PickerInitialState; repos: PublicRepository[]; repoLoadFailed: boolean }> {
  const jar = await cookies();
  const browser = jar.get(browserCookie(siteUrl()).name)?.value ?? null;
  const [repos, connection] = await Promise.all([listPublicRepos(login), loadRepositoryConnection(userId, browser)]);
  return { picker: { userKey: userId, connection }, repos: repos.ok ? repos.repos : [], repoLoadFailed: !repos.ok };
}

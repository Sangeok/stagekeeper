const ACCOUNT_PATH = "/settings/account";
const ACCOUNT_DELETED_PATH = "/account-deleted";
export const GITHUB_ACCESS_PARAM = "github";
export const GITHUB_ACCESS_UNCONFIRMED = "check";

export function accountPath(): string {
  return ACCOUNT_PATH;
}

export function accountDeletedPath(githubAccessRevoked = true): string {
  return githubAccessRevoked ? ACCOUNT_DELETED_PATH : `${ACCOUNT_DELETED_PATH}?${GITHUB_ACCESS_PARAM}=${GITHUB_ACCESS_UNCONFIRMED}`;
}

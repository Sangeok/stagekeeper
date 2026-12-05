export const TOKEN_KINDS = { user: "hu_" };

export const tokenPrefix = (kind) => {
  if (!Object.hasOwn(TOKEN_KINDS, kind)) throw new Error(`unknown token kind: ${kind}`);
  return TOKEN_KINDS[kind];
};

const tokenRe = (prefix) => new RegExp(`^${prefix}[A-Za-z0-9_-]{43}$`);

export function parseBearer(header, kind = "user") {
  const prefix = tokenPrefix(kind);
  if (typeof header !== "string") return null;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!m || !tokenRe(prefix).test(m[1])) return null;
  return m[1];
}

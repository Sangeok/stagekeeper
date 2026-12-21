import { createHash } from "node:crypto";

const blob = text => createHash("sha1").update(text).digest("hex");
const PAGE = /([?&])per_page=100&page=(\d+)$/;

export function fakeGitHub({ files = {}, routes = {} } = {}) {
  const store = new Map(Object.entries(files));
  const calls = [];
  const api = async (method, route, body) => {
    calls.push({ method, route, body });
    const page = PAGE.exec(route);
    const bare = route.replace(PAGE, "").replace(/\?$/, "");
    if (page && page[2] !== "1") return method === "GET" ? [] : null;
    const contents = /^\/repos\/([^/]+\/[^/]+)\/contents\/([^?]+)(?:\?ref=(.+))?$/.exec(bare);
    if (contents) {
      const [, repo, file, ref] = contents;
      const key = ref ? `${repo}@${ref}:${file}` : `${repo}:${file}`;
      const current = store.get(key);
      if (method === "GET") {
        if (current !== undefined) return { content: Buffer.from(current).toString("base64"), sha: blob(current) };
        const listed = [...store.keys()].filter(name => name.startsWith(`${key}/`)).map(name => ({ name: name.slice(key.length + 1) }));
        return listed.length ? listed : null;
      }
      if (current !== undefined && !body.sha) return { conflict: true, status: 422 };
      if ((current === undefined && body.sha) || (current !== undefined && body.sha !== blob(current))) return { conflict: true, status: 409 };
      store.set(key, Buffer.from(body.content, "base64").toString("utf8"));
      return {};
    }
    if (method === "GET") return bare in routes ? structuredClone(routes[bare]) : null;
    return {};
  };
  const json = key => (store.has(key) ? JSON.parse(store.get(key)) : null);
  const sent = (method, pattern) => calls.filter(call => call.method === method && pattern.test(call.route));
  return { api, store, calls, json, sent };
}

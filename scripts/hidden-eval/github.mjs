import { randomUUID } from "node:crypto";

export class GitHubError extends Error {
  constructor(method, route, status) {
    super(`GitHub ${method} ${route.split("?")[0]} answered ${status}`);
    this.status = status;
  }
}

export function client({ token, send = globalThis.fetch, base = "https://api.github.com" }) {
  return async (method, route, body, { conflict = [] } = {}) => {
    const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", authorization: `Bearer ${token}` };
    if (body) headers["content-type"] = "application/json";
    const response = await send(`${base}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (response.status === 404 && method === "GET") return null;
    if (conflict.includes(response.status)) return { conflict: true, status: response.status };
    if (!response.ok) throw new GitHubError(method, route, response.status);
    return response.status === 204 ? {} : response.json();
  };
}

export async function all(api, route, key) {
  const items = [];
  for (let page = 1; ; page += 1) {
    const separator = route.includes("?") ? "&" : "?";
    const body = await api("GET", `${route}${separator}per_page=100&page=${page}`);
    const batch = key ? (body?.[key] ?? []) : (body ?? []);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

const encode = text => Buffer.from(text, "utf8").toString("base64");
const decode = text => Buffer.from(text, "base64").toString("utf8");

export async function readText(api, repo, file, ref) {
  const body = await api("GET", `/repos/${repo}/contents/${file}${ref ? `?ref=${ref}` : ""}`);
  return body ? { text: decode(body.content), sha: body.sha } : null;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export const retry = { attempts: 8, wait: attempt => pause(250 * 2 ** Math.min(attempt, 4) * (0.5 + Math.random())) };

async function create(api, route, body) {
  for (let attempt = 1; ; attempt += 1) {
    const answer = await api("PUT", route, body, { conflict: [409, 422] });
    if (!answer.conflict || answer.status !== 409) return answer;
    if (attempt >= retry.attempts) throw new GitHubError("PUT", route, 409);
    await retry.wait(attempt);
  }
}

export async function update(api, repo, file, change, message) {
  for (let attempt = 1; attempt <= retry.attempts; attempt += 1) {
    const current = await readText(api, repo, file);
    const next = change(current ? JSON.parse(current.text) : null);
    const content = encode(`${JSON.stringify(next, null, 2)}\n`);
    const answer = await api("PUT", `/repos/${repo}/contents/${file}`, { message, content, ...(current ? { sha: current.sha } : {}) }, { conflict: [409, 422] });
    if (!answer.conflict) return next;
    if (attempt < retry.attempts) await retry.wait(attempt);
  }
  throw new Error(`${file} kept changing while it was updated`);
}

export async function claim(api, repo, file, value) {
  const answer = await create(api, `/repos/${repo}/contents/${file}`, { message: `claim ${file}`, content: encode(`${JSON.stringify(value)}\n`) });
  return !answer.conflict;
}

export async function record(api, repo, kind, value, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15);
  const file = `records/events/${stamp}-${kind}-${randomUUID().slice(0, 8)}.json`;
  const route = `/repos/${repo}/contents/${file}`;
  const answer = await create(api, route, { message: `${kind} event`, content: encode(`${JSON.stringify({ kind, at: now.toISOString(), ...value }, null, 2)}\n`) });
  if (answer.conflict) throw new GitHubError("PUT", route, answer.status);
  return file;
}

export const alert = (api, repo, mention, title, body) => api("POST", `/repos/${repo}/issues`, { title, body: `${body}\n\n@${mention}` });

export const setStatus = (api, repository, sha, state, description) => api("POST", `/repos/${repository}/statuses/${sha}`, { state, context: "hidden-eval", description: description.slice(0, 140) });

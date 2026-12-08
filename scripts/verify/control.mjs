import { createServer } from "node:http";

export const TOKEN_VARIABLE = "STAGEKEEPER_VERIFY_TOKEN";

export function startControl({ runId, token, stop }) {
  let stopping = false;
  const server = createServer((request, response) => {
    if (!token || request.headers.authorization !== `Bearer ${token}`) return void response.writeHead(403).end();
    if (request.method === "GET" && request.url === "/status") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ runId, pid: process.pid }));
      return;
    }
    if (request.method === "POST" && request.url === "/stop") {
      response.writeHead(202).end();
      if (!stopping) {
        stopping = true;
        Promise.resolve().then(stop).finally(() => server.close(() => process.exit(0)));
      }
      return;
    }
    response.writeHead(404).end();
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

const call = (port, token, method, path) =>
  fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) });

export async function controlStatus(port, token) {
  try {
    const response = await call(port, token, "GET", "/status");
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export async function requestStop(port, token) {
  try {
    return (await call(port, token, "POST", "/stop")).status === 202;
  } catch {
    return false;
  }
}

export async function controlClosed(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(3000) });
    return false;
  } catch (error) {
    return error?.cause?.code === "ECONNREFUSED";
  }
}

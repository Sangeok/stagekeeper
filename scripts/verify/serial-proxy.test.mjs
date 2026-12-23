import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { startSerialProxy } from "./serial-proxy.mjs";

const PROTOCOL_3 = 196608;
const QUERIES = 50;
const TIME_LIMIT_MS = 1_000;

function message(type, body = Buffer.alloc(0)) {
  const frame = Buffer.alloc(5 + body.length);
  frame.write(type, 0, "latin1");
  frame.writeInt32BE(4 + body.length, 1);
  body.copy(frame, 5);
  return frame;
}

const READY = message("Z", Buffer.from("I"));
const GREETING = Buffer.concat([message("R", Buffer.alloc(4)), READY]);
const ANSWER = Buffer.concat([message("T", Buffer.alloc(2)), message("D", Buffer.alloc(2)), message("C", Buffer.from("SELECT 1\0")), READY]);
const QUERY = message("Q", Buffer.from("SELECT 1\0"));

function startup() {
  const frame = Buffer.alloc(9);
  frame.writeInt32BE(9, 0);
  frame.writeInt32BE(PROTOCOL_3, 4);
  return frame;
}

async function receive(socket, length) {
  let received = Buffer.alloc(0);
  while (received.length < length) {
    const [chunk] = await once(socket, "data", { signal: AbortSignal.timeout(10_000) });
    received = Buffer.concat([received, chunk]);
  }
  return received;
}

test("queries answered in several messages, sent one after another, do not wait for delayed acknowledgements", { timeout: 60_000 }, async t => {
  const backend = createServer({ noDelay: true }, socket => {
    let greeted = false;
    socket.on("error", () => socket.destroy());
    socket.on("data", () => {
      socket.write(greeted ? ANSWER : GREETING);
      greeted = true;
    });
  });
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  const proxy = await startSerialProxy(`postgres://127.0.0.1:${backend.address().port}/postgres`);
  const client = connect({ port: Number(new URL(proxy.url).port), host: "127.0.0.1", noDelay: true });
  t.after(async () => {
    client.destroy();
    await proxy.close();
    await new Promise(resolve => backend.close(resolve));
  });
  await once(client, "connect");
  client.write(startup());
  assert.deepEqual(await receive(client, GREETING.length), GREETING);

  const started = performance.now();
  for (let query = 0; query < QUERIES; query += 1) {
    client.write(QUERY);
    assert.deepEqual(await receive(client, ANSWER.length), ANSWER);
  }
  const elapsed = performance.now() - started;

  assert.ok(elapsed < TIME_LIMIT_MS, `${QUERIES} queries took ${Math.round(elapsed)} ms`);
});

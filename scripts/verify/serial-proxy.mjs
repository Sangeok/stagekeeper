import { connect, createServer } from "node:net";

const PROTOCOL_3 = 196608;
const SSL_REQUEST = 80877103;
const GSS_REQUEST = 80877104;
const IDLE = 0x49;
const READY = 0x5a;
const AUTHENTICATION = 0x52;
const TERMINATE = 0x58;
const ENDS_CYCLE = new Set([0x53, 0x51, 0x46]);
const OPENS_CYCLE = new Set([0x50, 0x42, 0x44, 0x45, 0x43, 0x48]);
const GREETING = new Set([0x53, 0x4b, 0x5a]);

function message(type, text = "") {
  const body = Buffer.from(text ? `${text}\0` : "");
  const frame = Buffer.alloc(5 + body.length);
  frame[0] = type;
  frame.writeInt32BE(4 + body.length, 1);
  body.copy(frame, 5);
  return frame;
}

function reader(onFrame, typed) {
  let unread = Buffer.alloc(0);
  const state = { typed };
  return {
    state,
    push(chunk) {
      unread = unread.length ? Buffer.concat([unread, chunk]) : chunk;
      for (;;) {
        const offset = state.typed ? 1 : 0;
        if (unread.length < offset + 4) return;
        const end = offset + unread.readInt32BE(offset);
        if (unread.length < end) return;
        const frame = unread.subarray(0, end);
        unread = unread.subarray(end);
        onFrame(frame);
      }
    },
  };
}

export function startSerialProxy(backendUrl) {
  const address = new URL(backendUrl);
  const clients = new Set();
  const waiting = [];
  let backend = null;
  let greeting = null;
  let handshake = [];
  let holder = null;
  let status = IDLE;

  const forward = (client, frame) => {
    if (ENDS_CYCLE.has(frame[0])) {
      client.outstanding += 1;
      client.midCycle = false;
    } else if (OPENS_CYCLE.has(frame[0])) client.midCycle = true;
    backend.write(frame);
  };
  const settle = () => {
    for (;;) {
      if (holder) {
        if (holder.outstanding > 0) return;
        if (holder.closed && holder.midCycle) {
          forward(holder, message(0x53));
          return;
        }
        if (holder.closed && status !== IDLE) {
          forward(holder, message(0x51, "ROLLBACK"));
          return;
        }
        if (holder.midCycle || status !== IDLE) return;
        holder = null;
      }
      const next = waiting.shift();
      if (!next) return;
      next.queued = false;
      if (next.closed) continue;
      holder = next;
      const pending = next.pending;
      next.pending = [];
      for (const frame of pending) forward(next, frame);
    }
  };
  const openBackend = () => {
    const socket = connect({ port: Number(address.port), host: address.hostname === "localhost" ? "127.0.0.1" : address.hostname, noDelay: true });
    const frames = reader(frame => {
      const type = frame[0];
      if (type === READY) status = frame[5];
      if (!greeting) {
        if ((type === AUTHENTICATION && frame.readInt32BE(5) === 0) || GREETING.has(type)) handshake.push(frame);
        if (type === READY) {
          greeting = Buffer.concat(handshake);
          for (const client of clients) {
            if (client.awaitingGreeting && client !== holder) client.socket.write(greeting);
            client.awaitingGreeting = false;
          }
        }
      }
      if (holder && !holder.closed) holder.socket.write(frame);
      if (type === READY && holder) {
        holder.outstanding -= 1;
        settle();
      }
    }, true);
    socket.on("data", chunk => frames.push(chunk));
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      backend = null;
      greeting = null;
      handshake = [];
      holder = null;
      status = IDLE;
      waiting.length = 0;
      for (const client of clients) client.socket.destroy();
    });
    return socket;
  };
  const start = (client, frame) => {
    if (!backend) {
      backend = openBackend();
      holder = client;
      client.awaitingGreeting = true;
      client.outstanding = 1;
      backend.write(frame);
    } else if (greeting) client.socket.write(greeting);
    else client.awaitingGreeting = true;
  };
  const request = (client, frame) => {
    if (holder === client) return forward(client, frame);
    client.pending.push(frame);
    if (!client.queued) {
      client.queued = true;
      waiting.push(client);
    }
    settle();
  };

  const server = createServer({ noDelay: true }, socket => {
    const client = { socket, closed: false, queued: false, pending: [], outstanding: 0, midCycle: false, awaitingGreeting: false };
    clients.add(client);
    const frames = reader(frame => {
      if (frames.state.typed) {
        if (frame[0] === TERMINATE) socket.end();
        else request(client, frame);
        return;
      }
      const code = frame.readInt32BE(4);
      if (code === SSL_REQUEST || code === GSS_REQUEST) socket.write("N");
      else if (code !== PROTOCOL_3) socket.destroy();
      else {
        frames.state.typed = true;
        start(client, frame);
      }
    }, false);
    socket.on("data", chunk => frames.push(chunk));
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      if (client.closed) return;
      client.closed = true;
      clients.delete(client);
      if (holder === client && backend) settle();
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const url = new URL(backendUrl);
      url.hostname = "127.0.0.1";
      url.port = String(server.address().port);
      resolve({
        url: url.toString(),
        close: () => new Promise(done => {
          for (const client of clients) client.socket.destroy();
          backend?.destroy();
          server.close(() => done());
        }),
      });
    });
  });
}

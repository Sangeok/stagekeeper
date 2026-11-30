import { isDeepStrictEqual } from "node:util";

const EVIDENCE_TIMEOUT_MS = 20000;

export function createClaudeToolEvidence() {
  const announced = new Map(), pending = new Map();
  const seen = new Set();
  let closed = false;
  const reject = () => { throw new Error("Model tool evidence differs."); };
  const valid = id => typeof id === "string" && id.length > 0 && id.length <= 256;

  return {
    announce(id, name, args) {
      if (closed || !valid(id) || seen.has(id) || announced.size >= 100) reject();
      seen.add(id);
      const claim = { name, args };
      const waiter = pending.get(id);
      if (waiter) waiter.resolve(claim);
      else announced.set(id, claim);
    },
    async consume(id, name, args) {
      if (closed || !valid(id) || pending.has(id) || (seen.has(id) && !announced.has(id))) reject();
      let claim = announced.get(id);
      announced.delete(id);
      if (!claim) {
        if (pending.size >= 100) reject();
        const waiter = Promise.withResolvers();
        pending.set(id, waiter);
        const timer = setTimeout(() => waiter.resolve(null), EVIDENCE_TIMEOUT_MS);
        try { claim = await waiter.promise; }
        finally { clearTimeout(timer); pending.delete(id); }
      }
      if (closed || !claim || claim.name !== name || !isDeepStrictEqual(claim.args, args)) reject();
    },
    close() {
      closed = true;
      announced.clear();
      seen.clear();
      for (const waiter of pending.values()) waiter.resolve(null);
    },
  };
}

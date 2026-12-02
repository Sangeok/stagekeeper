import { createPublicKey, publicEncrypt } from "node:crypto";
import { readFileSync } from "node:fs";

export function mixedHoldRecipient(file) {
  if (!file) return null;
  const key = createPublicKey(readFileSync(file));
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 3072) throw Error("Invalid hold diagnostic recipient.");
  return key;
}

export function mixedItemHold(board, previous, recipient) {
  const run = board.run;
  const decision = previous && run && previous.runId === run.id && previous.slot === run.node
    ? previous.planReview?.afterReview?.findLast(call => call.tool === "resident_review_decide" &&
      call.outcome === "held" && call.decision === "blocked" && call.planCommit === board.planCommit)
    : null;
  const reason = board.results.at(-1);
  const hasReason = typeof reason === "string" && reason.length > 0 && reason.length <= 150;
  return { key: board.backlogItem.key, runId: run?.id ?? null, slot: run?.node ?? null, planCommit: board.planCommit,
    blocker: decision?.blocker ?? null, reasonStatus: !hasReason ? "missing" : recipient ? "encrypted" : "no-recipient",
    encryptedReason: hasReason && recipient ? publicEncrypt({ key: recipient, oaepHash: "sha256" }, Buffer.from(reason, "utf16le")).toString("base64") : null };
}

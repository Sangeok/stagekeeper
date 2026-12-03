import { createCipheriv, createPublicKey, publicEncrypt, randomBytes } from "node:crypto";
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

export function mixedAssignmentWait(run, advice, recipient) {
  const reason = run.waitReason || advice;
  const record = { runId: run.id, slot: "assign-work", reasonSource: run.waitReason ? "work-run" : advice ? "helper" : null };
  if (!reason || !recipient) return { ...record, reasonStatus: reason ? "no-recipient" : "missing", encryptedReason: null };
  const key = randomBytes(32), iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(reason, "utf16le"), cipher.final()]);
  return { ...record, reasonStatus: "encrypted", encryptedReason: {
    key: publicEncrypt({ key: recipient, oaepHash: "sha256" }, key).toString("base64"), iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64"),
  } };
}

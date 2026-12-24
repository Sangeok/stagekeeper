import assert from "node:assert/strict";
import { it } from "node:test";
import { redirect } from "next/navigation";
import { failure } from "@/fsd/shared/api/result";
import { DELETE_FAILED } from "./messages";
import { requestDeletion } from "./request-deletion";

it("a finished deletion keeps navigating instead of reporting a failure", async () => {
  await assert.rejects(requestDeletion(async () => redirect("/account-deleted"), "octo-owner"),
    (error: unknown) => error instanceof Error && "digest" in error && String(error.digest).includes(";/account-deleted;"));
});

it("a refusal shows its reason and a lost response shows the general failure", async () => {
  assert.equal(await requestDeletion(async () => failure("Type your username."), "octo"), "Type your username.");
  assert.equal(await requestDeletion(async () => { throw new TypeError("Failed to fetch"); }, "octo-owner"), DELETE_FAILED);
});

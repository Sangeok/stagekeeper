import { unstable_rethrow } from "next/navigation";
import type { ActionResult } from "@/fsd/shared/api/result";
import { DELETE_FAILED } from "./messages";

export type DeleteAccount = (confirmation: string) => Promise<ActionResult<never>>;

export async function requestDeletion(deleteAccount: DeleteAccount, confirmation: string): Promise<string | null> {
  try {
    const result = await deleteAccount(confirmation);
    return result && !result.success ? result.error : null;
  } catch (error) {
    unstable_rethrow(error);
    return DELETE_FAILED;
  }
}

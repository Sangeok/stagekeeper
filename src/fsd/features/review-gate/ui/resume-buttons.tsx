"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/fsd/shared/ui/button";
import { resumeTargetsFor } from "../model/gate-source";
import { CARD_BUTTON_NARROW } from "./card-button";
import { resumeLabel, resumePrimaryFor, resumeToast } from "../model/gate-text";
import type { InboxItem, TransitionAction } from "../model/inbox-item";
export function ResumeButtons({ item, transition: moveItem }: { item: Pick<InboxItem, "key" | "status" | "heldFrom" | "updatedAt">; transition: TransitionAction }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const targets = resumeTargetsFor(item.status);
  const primary = resumePrimaryFor(item.heldFrom);
  const secondary = targets.find((to) => to !== primary);

  const resume = (to: string) => {
    startTransition(async () => {
      const result = await moveItem({ key: item.key, to, expectedUpdatedAt: item.updatedAt });
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      toast.success(resumeToast(to, item.key));
      router.refresh();
    });
  };

  if (!targets.includes(primary)) return null;
  return (
    <>
      <Button variant="mine-outline" className={CARD_BUTTON_NARROW} disabled={isPending} onClick={() => resume(primary)}>
        {resumeLabel(primary)}
      </Button>
      {secondary !== undefined ? (
        <button
          type="button"
          disabled={isPending}
          onClick={() => resume(secondary)}
          className="text-sm text-ink underline underline-offset-2 disabled:opacity-50 max-sm:w-full max-sm:text-center"
        >
          {resumeLabel(secondary)} instead
        </button>
      ) : null}
    </>
  );
}

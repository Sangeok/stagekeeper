import Link from "next/link";
import type { ReactElement } from "react";
import { billingPath } from "@/fsd/shared/routes/billing";

export function RepositoryCapNote(): ReactElement {
  return <p className="text-sm text-quiet">
    To connect another, disconnect one or <Link href={billingPath()} className="font-medium text-ink">compare plans</Link>.
  </p>;
}

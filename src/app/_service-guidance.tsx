import { Suspense } from "react";
import { ServiceGuidance } from "@/fsd/features/service-guidance";
import { guidanceSwitch } from "@/server/operations/api";
import { serviceGuidanceEnabled } from "@/server/operations/api.server";
import type { GuidanceSurface } from "@/server/operations/contracts";

async function EnabledGuidance({ surface }: { surface: GuidanceSurface }) {
  return await serviceGuidanceEnabled() ? <ServiceGuidance surface={surface} /> : null;
}

export function ServiceGuidanceSlot({ surface }: { surface: GuidanceSurface }) {
  return guidanceSwitch()
    ? <Suspense fallback={null}><EnabledGuidance surface={surface} /></Suspense>
    : null;
}

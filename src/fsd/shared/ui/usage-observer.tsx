"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { mountUsageObservation, observeUsagePath } from "../lib/usage-observation";

export function UsageObserver({ origin }: { origin: string }) {
  const pathname = usePathname();
  useEffect(() => mountUsageObservation(origin), [origin]);
  useEffect(() => observeUsagePath(pathname), [origin, pathname]);
  return null;
}

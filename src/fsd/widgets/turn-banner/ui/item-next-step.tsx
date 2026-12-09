"use client";

import { useState, type ReactElement } from "react";
import type { NextStep } from "../model/turn";
import type { RuntimeClient } from "../model/next-step";
import { NextStepContent } from "./next-step";

export function ItemNextStep({ step, defaultClient }: { step: NextStep; defaultClient: RuntimeClient }): ReactElement | null {
  const [client, setClient] = useState<RuntimeClient>(defaultClient);
  return <NextStepContent steps={[step]} client={client} onClientChange={setClient} showWatch={false} />;
}


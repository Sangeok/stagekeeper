export type StepContractRef = Readonly<{ type: string; revision: number }>;

export type StepContract = Readonly<{
  ref: StepContractRef;
  capabilities: readonly string[];
  resumable: boolean;
  acceptsInput(value: unknown): boolean;
  acceptsResult(value: unknown, input: unknown): boolean;
}>;

export type StepRegistry = {
  resolve(ref: unknown): StepContract | undefined;
};

const identifier = /^[a-z][a-z0-9-]*$/;
function validRef(ref: unknown): ref is StepContractRef {
  return !!ref && typeof ref === "object" && "type" in ref && typeof ref.type === "string" && identifier.test(ref.type)
    && "revision" in ref && typeof ref.revision === "number" && Number.isSafeInteger(ref.revision) && ref.revision > 0;
}
const contractKey = (ref: StepContractRef) => `${ref.type}@${ref.revision}`;

export function createStepRegistry(contracts: readonly StepContract[]): StepRegistry {
  const registrations = new Map<string, StepContract>();
  for (const contract of contracts) {
    if (!validRef(contract.ref)) throw new Error("Invalid step contract identity.");
    const id = contractKey(contract.ref);
    if (contract.capabilities.some(capability => !identifier.test(capability))) {
      throw new Error("Invalid step capability.");
    }
    if (registrations.has(id)) throw new Error("Step contract is already registered.");
    registrations.set(id, Object.freeze({
      ...contract,
      ref: Object.freeze({ ...contract.ref }),
      capabilities: Object.freeze([...new Set(contract.capabilities)]),
    }));
  }
  return Object.freeze({
    resolve: (ref: unknown) => validRef(ref) ? registrations.get(contractKey(ref)) : undefined,
  });
}

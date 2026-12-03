import { isModelTarget } from "../../shared/execution/model-selection.mjs";

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function legacySlotId(pipeline, slot) {
  return `legacy:${encodeURIComponent(pipeline)}:${encodeURIComponent(slot)}`;
}

export function validModelPolicy(policy, steps, pipeline) {
  if (!object(policy) || policy.version !== 1 || !(policy.workflow === null || isModelTarget(policy.workflow))
    || !object(policy.slots) || !object(policy.overrides) || Object.keys(policy).some(key => !["version", "workflow", "slots", "overrides"].includes(key))) return false;
  const ids = Object.values(policy.slots);
  if (ids.length !== steps.length || new Set(ids).size !== ids.length) return false;
  return steps.every(step => {
    if (!Object.hasOwn(policy.slots, step)) return false;
    const id = policy.slots[step];
    return typeof id === "string" && (uuid.test(id) || id === legacySlotId(pipeline, step) || (step === "feature-scout" && id === legacySlotId(pipeline, "scout"))
      || (step === "doc-auditor" && id === legacySlotId(pipeline, "doc-audit")) || (step.startsWith("discover-work") && id === legacySlotId(pipeline, step.replace(/^discover-work/, "work-discoverer"))));
  }) && Object.entries(policy.overrides).every(([key, choice]) => key.length > 0 && isModelTarget(choice));
}

export function slotPath(definition, pipeline, step) {
  return definition.modelPolicy?.slots[step] ?? legacySlotId(pipeline, step);
}

export function routingIdentity(value) {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(routingIdentity).join(",")}]`;
  if (typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${routingIdentity(value[key])}`).join(",")}}`;
}

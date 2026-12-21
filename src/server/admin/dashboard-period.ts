import { z } from "zod";
import { metricsDateRangeSchema, metricsLocalDay, metricsPeriod, type MetricsPeriod } from "./metrics-access";

const dashboardInput = metricsDateRangeSchema.extend({ compare: z.enum(["previous", "month", "none"]) });
const dayMs = 86_400_000;
const earliest = Date.parse("0001-01-01");
const latest = Date.parse("9999-12-31");

type Comparison = { state: "off" | "partial" | "unaligned" } | { state: "available"; from: string; until: string };

function previousMonth(day: number) {
  const source = new Date(day);
  const date = source.getUTCDate();
  source.setUTCMonth(source.getUTCMonth() - 1);
  return source.getUTCDate() === date ? source.getTime() : NaN;
}

function comparisonFor({ from, until, asOf }: MetricsPeriod, mode: z.infer<typeof dashboardInput>["compare"]): Comparison {
  if (mode === "none") return { state: "off" };
  const first = Date.parse(from);
  const end = Date.parse(until);
  if (end === Date.parse(metricsLocalDay(asOf)) + dayMs) return { state: "partial" };
  const duration = end - first;
  const priorStart = mode === "previous" ? first - duration : previousMonth(first);
  const priorEnd = mode === "previous" ? first : previousMonth(end - dayMs) + dayMs;
  if (priorStart < earliest || priorEnd > latest || priorEnd > first || priorEnd - priorStart !== duration) {
    return { state: "unaligned" };
  }
  return { state: "available", from: new Date(priorStart).toISOString().slice(0, 10), until: new Date(priorEnd).toISOString().slice(0, 10) };
}

export function dashboardPeriod(input: unknown, asOf: Date) {
  const parsed = dashboardInput.safeParse(input);
  if (!parsed.success) return null;
  const { compare, ...range } = parsed.data;
  const period = metricsPeriod(range, asOf);
  if (!period) return null;
  const comparison = comparisonFor(period, compare);
  const previous = comparison.state === "available" ? { from: comparison.from, until: comparison.until, asOf } : null;
  return { period, compare, comparison, previous };
}

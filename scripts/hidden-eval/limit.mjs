export const DAILY_LIMIT = 3;

export const kstDay = date => new Date(date.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);

export function used(usage, now) {
  return usage?.day === kstDay(now) ? usage.count : 0;
}

export function admit(usage, now, limit = DAILY_LIMIT) {
  const count = used(usage, now);
  if (count >= limit) return { allowed: false, next: { day: kstDay(now), count } };
  return { allowed: true, next: { day: kstDay(now), count: count + 1 } };
}

export function enqueue(backlog, entry) {
  const current = (backlog ?? []).find(item => item.pr === entry.pr);
  const rest = (backlog ?? []).filter(item => item.pr !== entry.pr);
  return [...rest, { pr: entry.pr, sha: entry.sha, queuedAt: current?.queuedAt ?? entry.queuedAt }];
}

export const dequeue = (backlog, pr) => (backlog ?? []).filter(item => item.pr !== pr);

export function dueFromBacklog({ backlog, heads, usage, now, limit = DAILY_LIMIT }) {
  const remaining = Math.max(0, limit - used(usage, now));
  return (backlog ?? [])
    .filter(item => heads.has(item.pr))
    .sort((left, right) => left.queuedAt.localeCompare(right.queuedAt))
    .slice(0, remaining)
    .map(item => ({ pr: item.pr, sha: heads.get(item.pr) }));
}

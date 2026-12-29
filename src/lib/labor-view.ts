
export type LaborTone = "none" | "under" | "near" | "over";

export interface LocationDay {
  /** this area's scheduled cost plus every other area's at the location */
  costCents: number;
  /** % of the day's expected sales (5-week same-weekday average); null = no sales figure */
  pct: number | null;
  /** against the location's target: under ≤ target, near ≤ target + 3, over above that */
  tone: LaborTone;
}

export function locationDay(
  areaCostCents: number,
  otherAreasCostCents: number,
  expectedSalesCents: number | null,
  targetPct: number | null,
): LocationDay {
  const costCents = areaCostCents + otherAreasCostCents;
  const pct =
    expectedSalesCents != null && expectedSalesCents > 0 ? Math.round((costCents / expectedSalesCents) * 100) : null;
  const tone: LaborTone =
    pct == null || targetPct == null ? "none" : pct <= targetPct ? "under" : pct <= targetPct + 3 ? "near" : "over";
  return { costCents, pct, tone };
}

export interface WeekHours {
  scheduled: number;
  /** sum of the 5-week average row; null when no day has any sample */
  average: number | null;
  /** scheduled − average; null with average */
  difference: number | null;
  /** "actual" when every sampled day came from timecards; "scheduled" when any fell back to scheduled hours */
  source: "actual" | "scheduled" | null;
}

export function weekHours(
  scheduledHours: number,
  comps: Array<{ hours: number; source: "actual" | "scheduled"; sampleCount: number }>,
): WeekHours {
  const sampled = comps.filter((c) => c.sampleCount > 0);
  if (sampled.length === 0) return { scheduled: scheduledHours, average: null, difference: null, source: null };
  const average = sampled.reduce((s, c) => s + c.hours, 0);
  return {
    scheduled: scheduledHours,
    average,
    difference: scheduledHours - average,
    source: sampled.every((c) => c.source === "actual") ? "actual" : "scheduled",
  };
}

/** "+45.1 h" / "−3.0 h" / "0.0 h" — a sign is always shown so the direction reads at a glance. */
export function signedHours(h: number): string {
  const r = Math.round(h * 10) / 10;
  if (r === 0) return "0.0 h";
  return `${r > 0 ? "+" : "−"}${Math.abs(r).toFixed(1)} h`;
}

/** $1,140 — whole dollars with a thousands separator. */
export function dollars(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString("en-US")}`;
}

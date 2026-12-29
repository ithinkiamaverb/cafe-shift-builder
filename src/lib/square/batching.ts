
export interface BatchableShift {
  squareShiftId: string;
  startAt: Date;
}

const MAX_PER_BATCH = 100;
const TWO_WEEKS_MS = 14 * 24 * 3_600_000;

/**
 * Group shifts into publishable batches: each batch ≤100 shifts and all
 * start times within a 14-day span. Greedy over chronologically sorted input.
 */
export function batchForPublish(shifts: BatchableShift[]): BatchableShift[][] {
  const sorted = [...shifts].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const batches: BatchableShift[][] = [];
  let current: BatchableShift[] = [];
  let windowStart = 0;

  for (const s of sorted) {
    const fitsWindow =
      current.length === 0 || s.startAt.getTime() - windowStart < TWO_WEEKS_MS;
    if (current.length >= MAX_PER_BATCH || !fitsWindow) {
      batches.push(current);
      current = [];
    }
    if (current.length === 0) windowStart = s.startAt.getTime();
    current.push(s);
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

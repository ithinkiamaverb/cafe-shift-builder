export function isBeingSent(
  shift: { startAt: string | Date; status: string; squareShiftId: string | null; deleted?: boolean },
  rangeStart?: string | null,
  rangeEnd?: string | null,
): boolean {
  if (shift.deleted) return false;
  if (shift.squareShiftId && shift.status === "published") return false;
  const start = new Date(shift.startAt).getTime();
  if (rangeStart && start < new Date(`${rangeStart}T00:00:00Z`).getTime()) return false;
  if (rangeEnd && start > new Date(`${rangeEnd}T23:59:59Z`).getTime()) return false;
  return true;
}

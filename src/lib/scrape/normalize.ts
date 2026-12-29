import { createHash } from "node:crypto";

export interface ScrapedTimeOff {
  employeeName: string;
  squareTeamMemberId?: string;
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
  status: "approved" | "pending" | "declined";
  reason?: string;
}

export interface ScrapedAvailability {
  employeeName: string;
  squareTeamMemberId?: string;
  dayOfWeek: number | null;
  startDate?: string | null;
  endDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  type: "available" | "unavailable" | "preferred";
}

/**
 * Stable hash over identity fields only (NOT raw markup, which changes with
 * Square's DOM). Same logical record → same hash → idempotent upsert.
 */
export function timeOffHash(employeeId: string, r: ScrapedTimeOff): string {
  return sha256(
    ["timeoff", employeeId, r.startDate, r.endDate, r.startTime ?? "", r.endTime ?? "", r.status].join("|"),
  );
}

export function availabilityHash(employeeId: string, r: ScrapedAvailability): string {
  return sha256(
    [
      "availability",
      employeeId,
      r.dayOfWeek ?? "",
      r.startDate ?? "",
      r.endDate ?? "",
      r.startTime ?? "",
      r.endTime ?? "",
      r.type,
    ].join("|"),
  );
}

export const manualTimeOffHash = timeOffHash;
export const manualAvailabilityHash = availabilityHash;

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export function isFormerStaff(
  name: string,
  employees: Array<{ displayName: string; status?: string }>,
): boolean {
  const same = employees.filter((e) => e.displayName.trim().toLowerCase() === name.trim().toLowerCase());
  return same.length > 0 && same.every((e) => e.status === "INACTIVE");
}

export interface ExistingScrapedTimeOff {
  id: number;
  employeeId: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  status: "approved" | "pending" | "declined";
  missedRuns?: number;
}

export interface TimeOffSyncPlan {
  insert: Array<ScrapedTimeOff & { employeeId: string; hash: string }>;
  /** Same request, new status in Square (e.g. pending → approved): update in place. */
  updateStatus: Array<{ id: number; status: ScrapedTimeOff["status"]; hash: string }>;
  remove: number[];
  missed: number[];
  seenAgain: number[];
}

/** A read this far below the last good one is a broken page, not withdrawn requests. */
export const SHORT_READ_RATIO = 0.8;

export function isShortRead(found: number, lastGoodFound: number | null, acceptedFound: number | null = null): boolean {
  if (lastGoodFound == null || lastGoodFound <= 0) return false;
  if (found >= lastGoodFound * SHORT_READ_RATIO) return false;
  if (acceptedFound != null && found >= acceptedFound * SHORT_READ_RATIO) return false;
  return true;
}

function requestKey(employeeId: string, r: { startDate: string; endDate: string; startTime?: string | null; endTime?: string | null }) {
  return [employeeId, r.startDate, r.endDate, r.startTime ?? "", r.endTime ?? ""].join("|");
}

export function planTimeOffSync(
  existing: ExistingScrapedTimeOff[],
  scraped: Array<ScrapedTimeOff & { employeeId: string }>,
  takenHashes: Set<string>,
  today: string,
  opts: { shortRead?: boolean } = {},
): TimeOffSyncPlan {
  const plan: TimeOffSyncPlan = { insert: [], updateStatus: [], remove: [], missed: [], seenAgain: [] };
  const byKey = new Map(existing.map((e) => [requestKey(e.employeeId, e), e]));
  const seen = new Set<string>();

  for (const r of scraped) {
    const key = requestKey(r.employeeId, r);
    if (seen.has(key)) continue; // duplicate row on the page: first wins
    seen.add(key);
    const hash = timeOffHash(r.employeeId, r);
    const row = byKey.get(key);
    if (!row) {
      if (!takenHashes.has(hash)) plan.insert.push({ ...r, hash });
      continue;
    }
    if ((row.missedRuns ?? 0) > 0) plan.seenAgain.push(row.id);
    if (row.status === r.status) continue;
    if (takenHashes.has(hash)) plan.remove.push(row.id); // a manual row already says this
    else plan.updateStatus.push({ id: row.id, status: r.status, hash });
  }

  if (scraped.length > 0 && !opts.shortRead) {
    for (const [key, row] of byKey) {
      if (seen.has(key) || row.endDate < today) continue;
      if ((row.missedRuns ?? 0) >= 1) plan.remove.push(row.id);
      else plan.missed.push(row.id);
    }
  }
  return plan;
}

export interface ExistingScrapedAvailability {
  id: number;
  employeeId: string;
  hash: string;
}

export interface AvailabilitySyncPlan {
  insert: Array<ScrapedAvailability & { employeeId: string; hash: string }>;
  remove: number[];
}

export function planAvailabilitySync(
  existing: ExistingScrapedAvailability[],
  listedEmployeeIds: string[],
  scraped: Array<ScrapedAvailability & { employeeId: string }>,
): AvailabilitySyncPlan {
  const plan: AvailabilitySyncPlan = { insert: [], remove: [] };
  if (listedEmployeeIds.length === 0) return plan;
  const listed = new Set(listedEmployeeIds);
  const wanted = new Map<string, ScrapedAvailability & { employeeId: string; hash: string }>();
  for (const r of scraped) {
    const hash = availabilityHash(r.employeeId, r);
    wanted.set(hash, { ...r, hash });
  }
  const have = new Set<string>();
  for (const row of existing) {
    if (!listed.has(row.employeeId)) continue;
    if (wanted.has(row.hash)) have.add(row.hash);
    else plan.remove.push(row.id);
  }
  for (const [hash, r] of wanted) if (!have.has(hash)) plan.insert.push(r);
  return plan;
}

export function matchEmployee(
  r: { employeeName: string; squareTeamMemberId?: string },
  employees: Array<{ id: string; displayName: string; status?: string }>,
  nameMappings: Record<string, string>,
): string | null {
  if (r.squareTeamMemberId) return r.squareTeamMemberId;
  const mapped = nameMappings[r.employeeName.trim().toLowerCase()];
  if (mapped) return mapped;
  const matches = employees.filter(
    (e) => e.displayName.trim().toLowerCase() === r.employeeName.trim().toLowerCase(),
  );
  if (matches.length === 1) return matches[0].id;
  const active = matches.filter((e) => e.status === "ACTIVE");
  return active.length === 1 ? active[0].id : null;
}

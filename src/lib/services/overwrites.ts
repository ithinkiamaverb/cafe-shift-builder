import { and, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { SquareApiError, type SquareClient, type SquareDraftShiftDetails } from "@/lib/square/client";
import { readClient, sameAsSquare } from "@/lib/services/import-square";
import { shiftLine, type ShiftWhoWhen } from "@/lib/shift-history";

export interface Overwrite {
  shiftId: string;
  kind: "replace" | "remove";
  /** what Square shows staff now */
  staffSee: string;
  /** what they will see after the publish */
  willBe: string;
}

export interface PendingRow {
  id: string;
  squareShiftId: string;
  employeeId: string | null;
  squareJobId: string;
  startAt: Date;
  endAt: Date;
  breakMin: number;
  note: string | null;
  status: "draft" | "published" | "edited_after_publish";
  deleted: boolean;
  scheduleId: number;
}

const snap = (d: { employeeId: string | null; startAt: string; endAt: string }, names: Map<string, string>): ShiftWhoWhen => ({
  employee_id: d.employeeId,
  employee_name: d.employeeId ? (names.get(d.employeeId) ?? null) : null,
  start_at: d.startAt,
  end_at: d.endAt,
});

/** Pure: compare the rows a publish would send with what Square shows staff. */
export function planOverwrites(
  pending: PendingRow[],
  shownBySquareId: Map<string, SquareDraftShiftDetails | null>,
  names: Map<string, string>,
  jobTitles: Map<string, string>,
  tz: string,
): Overwrite[] {
  const out: Overwrite[] = [];
  const sorted = [...pending].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  for (const row of sorted) {
    const shown = shownBySquareId.get(row.squareShiftId);
    if (!shown || shown.is_deleted) continue; // staff see nothing for this shift yet: a publish adds, it does not replace
    const theirs = snap({ employeeId: shown.team_member_id ?? null, startAt: shown.start_at, endAt: shown.end_at }, names);
    const staffSee = shiftLine(theirs, tz);
    if (row.deleted) {
      out.push({ shiftId: row.id, kind: "remove", staffSee, willBe: "removed" });
      continue;
    }
    const mine = { employeeId: row.employeeId, jobId: row.squareJobId, startAt: row.startAt.toISOString(), endAt: row.endAt.toISOString(), note: row.note, deleted: false };
    if (sameAsSquare(mine, shown)) continue;
    const ours = snap(mine, names);
    const sameTime = new Date(shown.start_at).getTime() === row.startAt.getTime() && new Date(shown.end_at).getTime() === row.endAt.getTime();
    const samePerson = (shown.team_member_id ?? null) === row.employeeId;
    const parts: string[] = [];
    if (!sameTime) parts.push(shiftLine(ours, tz));
    else if (!samePerson) parts.push(ours.employee_id ? (ours.employee_name ?? "someone no longer on the roster") : "open shift");
    if (shown.job_id !== row.squareJobId) parts.push(`job ${jobTitles.get(row.squareJobId) ?? row.squareJobId}`);
    if ((shown.notes ?? "") !== (row.note ?? "")) parts.push(row.note ? `note "${row.note}"` : "no note");
    out.push({ shiftId: row.id, kind: "replace", staffSee, willBe: parts.join(", ") });
  }
  return out;
}

/** At most this many pending shifts are read from Square per look. */
const CHECK_CAP = 120;

export async function publishOverwrites(scheduleId: number, client?: SquareClient) {
  const db = await getDb();
  const [sched] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, scheduleId));
  if (!sched) throw new Error("Schedule not found");
  const [loc] = await db.select().from(schema.locations).where(eq(schema.locations.id, sched.locationId));
  const tz = loc?.timezone ?? "America/Denver";
  const rows = (await db.select().from(schema.shifts).where(and(eq(schema.shifts.scheduleId, scheduleId), isNotNull(schema.shifts.squareShiftId)))).filter(
    (s) => s.deleted || s.status !== "published",
  );
  const square = client ?? readClient();
  const shown = new Map<string, SquareDraftShiftDetails | null>();
  let unreadable = 0;
  const batch = rows.slice(0, CHECK_CAP);
  for (let i = 0; i < batch.length; i += 5) {
    await Promise.all(
      batch.slice(i, i + 5).map(async (r) => {
        try {
          const live = (await square.retrieveScheduledShift(r.squareShiftId!)).scheduled_shift;
          shown.set(r.squareShiftId!, live?.published_shift_details ?? null);
        } catch (e) {
          if (e instanceof SquareApiError && e.status === 404) shown.set(r.squareShiftId!, null);
          else unreadable++;
        }
      }),
    );
  }
  const names = new Map((await db.select({ id: schema.employees.id, name: schema.employees.displayName }).from(schema.employees)).map((e) => [e.id, e.name]));
  const jobTitles = new Map((await db.select().from(schema.jobs)).map((j) => [j.id, j.title]));
  const overwrites = planOverwrites(
    batch.map((r) => ({ ...r, squareShiftId: r.squareShiftId! })),
    shown,
    names,
    jobTitles,
    tz,
  );
  return { overwrites, checked: batch.length, unreadable, notChecked: rows.length - batch.length, squareEnv: square.env };
}

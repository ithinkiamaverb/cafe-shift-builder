/**
 * Who changed a shift. The history rows themselves are written by the database trigger
 * shifts_history_trg (migration 0015): every insert, delete, and update that changes
 * something staff or a manager could notice becomes one shift_history row with the
 * shift before and after. App code only says WHO: every write to `shifts` spreads
 * stamp(actor) into its values, and a delete goes through removeShifts().
 * tests/shift-history.test.ts fails the build if a writer in src/ does neither.
 */
import { inArray } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { ShiftSnapshot } from "@/db/schema";

/** The name stored with a change: a manager's name, with the screen when it is not a plain edit. */
export type Actor = string;

export const AUTOMATIC_PULL: Actor = "Pull from Square (automatic)";
export const by = (manager: { name: string }, how?: string): Actor => (how ? `${manager.name} (${how})` : manager.name);

let lastStamp = 0;
export function stamp(actor: Actor) {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return { changedBy: actor, changedAt: new Date(lastStamp) };
}

/** Delete shifts for good, recorded under this actor. */
export async function removeShifts(ids: string[], actor: Actor) {
  if (ids.length === 0) return;
  const db = await getDb();
  // the trigger reads the name for a delete from this mark (a delete has no new row to carry it)
  await db.update(schema.shifts).set(stamp(`del:${actor}`)).where(inArray(schema.shifts.id, ids));
  await db.delete(schema.shifts).where(inArray(schema.shifts.id, ids));
}

// ---- reading history, in a manager's words --------------------------------

export interface HistoryEntry {
  at: Date | string;
  actor: string | null;
  action: "created" | "changed" | "deleted";
  before: ShiftSnapshot | null;
  after: ShiftSnapshot | null;
  changed: string[];
}

const STATUS_WORDS: Record<string, string> = {
  draft: "draft (staff do not see it)",
  published: "published",
  edited_after_publish: "changed since publish",
};

function clock(iso: string, tz: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).replace(":00", "").replace(" AM", "a").replace(" PM", "p");
}
function dayOf(iso: string, tz: string): string {
  const d = new Date(iso);
  const wd = d.toLocaleDateString("en-US", { timeZone: tz, weekday: "short" });
  const md = d.toLocaleDateString("en-US", { timeZone: tz, month: "numeric", day: "numeric" });
  return `${wd} ${md}`;
}
/** The four facts a one-line description of a shift needs. */
export type ShiftWhoWhen = Pick<ShiftSnapshot, "employee_id" | "employee_name" | "start_at" | "end_at">;
const person = (s: ShiftWhoWhen) => (s.employee_id ? (s.employee_name ?? "someone no longer on the roster") : "open shift");

export function shiftLine(s: ShiftWhoWhen, tz: string): string {
  return `${dayOf(s.start_at, tz)} ${clock(s.start_at, tz)}–${clock(s.end_at, tz)} ${person(s)}`;
}

/** One history row as a sentence: what changed, from what, to what. */
export function describeChange(e: HistoryEntry, tz: string, jobTitle: (id: string) => string = (id) => id): string {
  if (e.action === "created" && e.after) return `created: ${shiftLine(e.after, tz)}${e.after.square_shift_id ? " (from Square)" : ""}`;
  if (e.action === "deleted" && e.before) return `deleted for good: ${shiftLine(e.before, tz)}`;
  const b = e.before;
  const a = e.after;
  if (!b || !a) return e.action;
  const parts: string[] = [];
  const has = (k: string) => e.changed.includes(k);
  if (has("deleted")) parts.push(a.deleted ? "removed (staff lose it at the next publish)" : "put back");
  if (has("employee_id")) parts.push(`person: ${person(b)} → ${person(a)}`);
  if (has("start_at") || has("end_at")) {
    const sameDay = dayOf(b.start_at, tz) === dayOf(a.start_at, tz);
    parts.push(`time: ${dayOf(b.start_at, tz)} ${clock(b.start_at, tz)}–${clock(b.end_at, tz)} → ${sameDay ? "" : `${dayOf(a.start_at, tz)} `}${clock(a.start_at, tz)}–${clock(a.end_at, tz)}`);
  }
  if (has("square_job_id")) parts.push(`job: ${jobTitle(b.square_job_id)} → ${jobTitle(a.square_job_id)}`);
  if (has("break_min")) parts.push(`break: ${b.break_min} → ${a.break_min} min`);
  if (has("note")) parts.push(`note: ${b.note ? `"${b.note}"` : "none"} → ${a.note ? `"${a.note}"` : "none"}`);
  if (has("schedule_id")) parts.push("moved to another area or week");
  if (has("status") && !has("deleted")) parts.push(`status: ${STATUS_WORDS[b.status] ?? b.status} → ${STATUS_WORDS[a.status] ?? a.status}`);
  if (has("square_shift_id")) {
    if (!b.square_shift_id && a.square_shift_id) parts.push("sent to Square for the first time");
    else if (b.square_shift_id && !a.square_shift_id) parts.push("no longer in Square (deleted there): an app-only draft again");
    else parts.push("linked to a new Square shift");
  }
  return parts.join(" · ") || "changed";
}

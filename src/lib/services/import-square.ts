import { and, eq, gte, inArray, isNotNull, lt } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { SquareApiError, SquareClient, type SquareDraftShiftDetails, type SquareScheduledShift } from "@/lib/square/client";
import { ensureSchedule, recomputeWarnings } from "@/lib/services/schedule";
import { addDaysStr, localToUtc, utcToLocalDate, weekStartOf } from "@/lib/time";
import { nextShiftStatus, statusFromSquare } from "@/lib/shift-status";
import { fullError, recordRun } from "@/lib/sync-run";
import { AUTOMATIC_PULL, removeShifts, stamp, type Actor } from "@/lib/shift-history";

export interface ImportArea {
  id: number;
  name: string;
  squareJobIds: string[] | null;
  employeeIds: string[]; // tagged people
}

export interface LocalShift {
  id: string;
  squareShiftId: string;
  squareVersion: number | null;
  status: "draft" | "published" | "edited_after_publish";
  /** true when the row was changed in the app since it was inserted or last pulled. */
  editedHere: boolean;
  /** what the app's row says now; when given, a same-version shift is compared field by field */
  content?: LocalContent;
  /** the row is filed under another location or week than the one being pulled (moved in Square) */
  elsewhere?: boolean;
}

export interface LocalContent {
  employeeId: string | null;
  jobId: string;
  startAt: string; // ISO
  endAt: string; // ISO
  note: string | null;
  deleted: boolean;
}

export type ImportStatus = "draft" | "published" | "edited_after_publish";

export interface PlannedShift {
  squareShiftId: string;
  version: number | null;
  areaId: number;
  employeeId: string | null;
  jobId: string;
  startAt: string;
  endAt: string;
  note: string | null;
  status: ImportStatus;
}

export interface ImportPlan {
  insert: PlannedShift[];
  update: Array<PlannedShift & { localId: string }>;
  unchanged: number;
  conflicts: Array<{ squareShiftId: string; reason: string }>;
  /** same Square version, but the app's copy differs — the app's copy is kept and shown */
  keptHere: Array<{ squareShiftId: string; localId: string }>;
  /** same Square version and same content, wrong status here — the status is set from Square */
  heal: Array<{ squareShiftId: string; localId: string; status: ImportStatus }>;
  skipped: Array<{ squareShiftId: string; jobId: string; reason: string }>;
  /** rows filed elsewhere here that Square now holds in this location+week; each is also in `update` */
  moved: string[];
}

const SAME = (a?: SquareDraftShiftDetails, b?: SquareDraftShiftDetails) =>
  !!a &&
  !!b &&
  a.team_member_id === b.team_member_id &&
  a.job_id === b.job_id &&
  a.start_at === b.start_at &&
  a.end_at === b.end_at &&
  (a.notes ?? "") === (b.notes ?? "");

/** Does the app's row say what Square says? Unknown people count as an open shift (that is how they are stored). */
export function sameAsSquare(c: LocalContent, d: SquareDraftShiftDetails, knownEmployees?: Set<string>): boolean {
  const who = d.team_member_id && (!knownEmployees || knownEmployees.has(d.team_member_id)) ? d.team_member_id : null;
  return (
    !c.deleted &&
    c.employeeId === who &&
    c.jobId === d.job_id &&
    new Date(c.startAt).getTime() === new Date(d.start_at).getTime() &&
    new Date(c.endAt).getTime() === new Date(d.end_at).getTime() &&
    (c.note ?? "") === (d.notes ?? "")
  );
}

export function planImport(
  remote: SquareScheduledShift[],
  local: LocalShift[],
  areas: ImportArea[],
  knownEmployees?: Set<string>,
): ImportPlan {
  const plan: ImportPlan = { insert: [], update: [], unchanged: 0, conflicts: [], keptHere: [], heal: [], skipped: [], moved: [] };
  const byId = new Map(local.map((l) => [l.squareShiftId, l]));
  const seen = new Set<string>();

  for (const r of remote) {
    if (!r.id || seen.has(r.id)) continue; // Square can repeat a shift across result pages
    seen.add(r.id);
    const d = r.draft_shift_details ?? r.published_shift_details;
    if (!d) continue;
    if (d.is_deleted) {
      plan.skipped.push({ squareShiftId: r.id, jobId: d.job_id, reason: "deleted in Square (unpublished delete)" });
      continue;
    }

    const byJob = areas.filter((a) => a.squareJobIds?.includes(d.job_id));
    let candidates = byJob.length ? byJob : areas.filter((a) => a.squareJobIds === null);
    if (candidates.length > 1 && d.team_member_id) {
      const tagged = candidates.filter((a) => a.employeeIds.includes(d.team_member_id!));
      if (tagged.length) candidates = tagged;
    }
    if (candidates.length !== 1) {
      plan.skipped.push({
        squareShiftId: r.id,
        jobId: d.job_id,
        reason: candidates.length === 0 ? "no area covers this job" : "more than one area covers this job",
      });
      continue;
    }

    const status: ImportStatus = statusFromSquare(
      !!r.published_shift_details,
      !!r.published_shift_details && SAME(r.draft_shift_details ?? r.published_shift_details, r.published_shift_details),
    );
    const planned: PlannedShift = {
      squareShiftId: r.id,
      version: r.version ?? null,
      areaId: candidates[0].id,
      employeeId: d.team_member_id ?? null,
      jobId: d.job_id,
      startAt: d.start_at,
      endAt: d.end_at,
      note: d.notes ?? null,
      status,
    };

    const mine = byId.get(r.id);
    if (!mine) {
      plan.insert.push(planned);
    } else if (mine.elsewhere) {
      // Moved to this location or week in Square. The row's place here is wrong whatever
      // the version says, so it moves unless the app holds an edit Square has never seen.
      const nothingOwed = mine.status === "published" || !mine.editedHere || (!!mine.content && sameAsSquare(mine.content, d, knownEmployees));
      if (nothingOwed) {
        plan.update.push({ ...planned, localId: mine.id });
        plan.moved.push(r.id);
      } else {
        plan.conflicts.push({
          squareShiftId: r.id,
          reason: "moved to this location or week in Square and also edited here (not yet published) — kept the app's version where it was",
        });
      }
    } else if ((mine.squareVersion ?? -1) === (r.version ?? -1)) {
      const differs = !!mine.content && !sameAsSquare(mine.content, d, knownEmployees);
      if (differs && !mine.editedHere) plan.update.push({ ...planned, localId: mine.id });
      else if (differs) plan.keptHere.push({ squareShiftId: r.id, localId: mine.id });
      // Same version and same content, but the app's status disagrees with Square's own state
      // (left behind by the old reconcile, or by an edit made here and then undone): nothing
      // is owed to Square, so the status follows Square. Only the status changes.
      else if (mine.content && mine.status !== status) plan.heal.push({ squareShiftId: r.id, localId: mine.id, status });
      else plan.unchanged++;
    } else if (mine.status === "published" || !mine.editedHere) {
      plan.update.push({ ...planned, localId: mine.id });
    } else {
      plan.conflicts.push({ squareShiftId: r.id, reason: "changed in Square and also edited here (not yet published) — kept the app's version" });
    }
  }
  return plan;
}

export function planVanished(
  local: Array<{ id: string; squareShiftId: string; deleted: boolean; editedHere: boolean }>,
  remoteIds: Set<string>,
  notFound: Set<string>,
): { toCheck: string[]; purge: string[]; removed: string[]; unlink: string[] } {
  const missing = local.filter((l) => !remoteIds.has(l.squareShiftId));
  const gone = missing.filter((l) => notFound.has(l.squareShiftId));
  return {
    toCheck: missing.map((l) => l.squareShiftId),
    purge: gone.filter((l) => l.deleted).map((l) => l.id),
    removed: gone.filter((l) => !l.deleted && !l.editedHere).map((l) => l.id),
    unlink: gone.filter((l) => !l.deleted && l.editedHere).map((l) => l.id),
  };
}

/** At most this many missing shifts are re-read per location-week (search lag after a burst of writes). */
const VANISH_CHECK_CAP = 60;

export interface ImportReport {
  inserted: number;
  updated: number;
  unchanged: number;
  conflicts: ImportPlan["conflicts"];
  /** app shifts that differ from Square at the same version — kept, and offered "Use Square's version" */
  keptHere: ImportPlan["keptHere"];
  /** shifts whose status was wrong here and now follows Square (content was already the same) */
  healed: number;
  /** rows moved here from another location or week because Square moved the shift (counted in `updated` too) */
  moved: number;
  /** shifts deleted in Square that the app still wanted: kept as app-only drafts, created on the next publish */
  unlinked: Array<{ localId: string; squareShiftId: string }>;
  /** shifts deleted in Square and in the app: cleared here */
  purged: number;
  /** shifts deleted in Square that nobody edited here: removed here too, Square is right */
  removed: Array<{ localId: string; squareShiftId: string }>;
  /** grouped: job title → count, with the reason */
  skipped: Array<{ job: string; count: number; reason: string }>;
  unknownPeople: number;
  squareEnv: string;
}

/** Read Square with SQUARE_READ_ENV when set (lets a sandbox copy import real shifts but never publish to them). */
export function readClient() {
  const env = process.env.SQUARE_READ_ENV;
  return env === "production" || env === "sandbox" ? new SquareClient({ env }) : new SquareClient();
}

export async function importFromSquare(opts: { locationId: string; weekStart: string; client?: SquareClient; actor?: Actor }): Promise<ImportReport> {
  const db = await getDb();
  const actor = opts.actor ?? AUTOMATIC_PULL;
  const square = opts.client ?? readClient();
  const [location] = await db.select().from(schema.locations).where(eq(schema.locations.id, opts.locationId));
  if (!location) throw new Error(`Unknown location ${opts.locationId}`);
  const tz = location.timezone;
  const from = localToUtc(opts.weekStart, "00:00", tz);
  const to = localToUtc(addDaysStr(opts.weekStart, 7), "00:00", tz);

  const remote = (
    await square.searchScheduledShifts({
      locationIds: [opts.locationId],
      startAtMin: from.toISOString(),
      startAtMax: to.toISOString(),
    })
  ).filter((r) => {
    const d = r.draft_shift_details ?? r.published_shift_details;
    return d && new Date(d.start_at) >= from && new Date(d.start_at) < to;
  });

  const areaRows = await db
    .select()
    .from(schema.workAreas)
    .where(and(eq(schema.workAreas.locationId, opts.locationId), eq(schema.workAreas.archived, false)));
  const tags = areaRows.length
    ? await db.select().from(schema.employeeTags).where(inArray(schema.employeeTags.workAreaId, areaRows.map((a) => a.id)))
    : [];
  const areas: ImportArea[] = areaRows.map((a) => ({
    id: a.id,
    name: a.name,
    squareJobIds: a.squareJobIds ?? null,
    employeeIds: tags.filter((t) => t.workAreaId === a.id).map((t) => t.employeeId),
  }));

  const localRows = await db
    .select({ shift: schema.shifts })
    .from(schema.shifts)
    .innerJoin(schema.schedules, eq(schema.shifts.scheduleId, schema.schedules.id))
    .where(
      and(
        eq(schema.schedules.locationId, opts.locationId),
        isNotNull(schema.shifts.squareShiftId),
        gte(schema.shifts.startAt, from),
        lt(schema.shifts.startAt, to),
      ),
    );
  type ShiftRow = typeof schema.shifts.$inferSelect;
  const toLocal = (s: ShiftRow, elsewhere: boolean): LocalShift => ({
    id: s.id,
    squareShiftId: s.squareShiftId!,
    squareVersion: s.squareVersion,
    status: s.status,
    // touched in the app after it was inserted or last pulled (pull and insert set both
    // clocks to the same instant); only drafts and moved rows consult it in planImport
    editedHere: s.updatedAt.getTime() - s.createdAt.getTime() > 1000,
    content: {
      employeeId: s.employeeId,
      jobId: s.squareJobId,
      startAt: s.startAt.toISOString(),
      endAt: s.endAt.toISOString(),
      note: s.note,
      deleted: s.deleted,
    },
    elsewhere,
  });
  const local: LocalShift[] = localRows.map(({ shift }) => toLocal(shift, false));

  // Square shifts this location+week holds that the app files somewhere else (another
  // location or week) — moved in Square. Found by Square id across every schedule.
  const haveIds = new Set(local.map((l) => l.squareShiftId));
  const missingIds = [...new Set(remote.map((r) => r.id).filter((id): id is string => !!id && !haveIds.has(id)))];
  const strays = missingIds.length
    ? await db.select().from(schema.shifts).where(inArray(schema.shifts.squareShiftId, missingIds))
    : [];
  const leftFrom = new Map(strays.map((s) => [s.id, s.scheduleId]));
  local.push(...strays.map((s) => toLocal(s, true)));

  const known = new Set((await db.select({ id: schema.employees.id }).from(schema.employees)).map((e) => e.id));
  const plan = planImport(remote, local, areas, known);

  let unknownPeople = 0;
  const person = (id: string | null) => {
    if (id && !known.has(id)) {
      unknownPeople++;
      return null; // keep the shift as an open shift rather than drop it
    }
    return id;
  };

  const touched = new Set<number>();
  const now = new Date();
  for (const p of plan.insert) {
    const sched = await ensureSchedule(opts.locationId, p.areaId, opts.weekStart);
    touched.add(sched.id);
    await db.insert(schema.shifts).values({
      scheduleId: sched.id,
      employeeId: person(p.employeeId),
      squareJobId: p.jobId,
      startAt: new Date(p.startAt),
      endAt: new Date(p.endAt),
      note: p.note,
      status: p.status,
      squareShiftId: p.squareShiftId,
      squareVersion: p.version,
      publishedAt: p.status === "draft" ? null : now,
      createdAt: now,
      updatedAt: now,
      ...stamp(actor),
    });
  }
  for (const p of plan.update) {
    const sched = await ensureSchedule(opts.locationId, p.areaId, opts.weekStart);
    touched.add(sched.id);
    const from = leftFrom.get(p.localId);
    if (from !== undefined) touched.add(from); // the schedule a moved row leaves needs its warnings redone
    await db
      .update(schema.shifts)
      .set({
        scheduleId: sched.id,
        employeeId: person(p.employeeId),
        squareJobId: p.jobId,
        startAt: new Date(p.startAt),
        endAt: new Date(p.endAt),
        note: p.note,
        status: nextShiftStatus(p.status, { type: "pulled_from_square", squareStatus: p.status }),
        squareVersion: p.version,
        updatedAt: now,
        createdAt: now, // resets the "edited here" clock: this row now matches Square
        ...stamp(actor),
      })
      .where(eq(schema.shifts.id, p.localId));
  }
  for (const h of plan.heal) {
    const [row] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, h.localId));
    if (!row) continue;
    await db
      .update(schema.shifts)
      .set({
        status: nextShiftStatus(row.status, { type: "pulled_from_square", squareStatus: h.status }),
        publishedAt: h.status === "draft" ? null : (row.publishedAt ?? now),
        updatedAt: now,
        createdAt: now, // resets the "edited here" clock: this row matches Square
        ...stamp(actor),
      })
      .where(eq(schema.shifts.id, h.localId));
  }

  // Shifts deleted in Square (planVanished): re-read each one search did not return, by id.
  const remoteIds = new Set(remote.map((r) => r.id).filter((x): x is string => !!x));
  const scoped = localRows.map(({ shift: s }) => ({ id: s.id, squareShiftId: s.squareShiftId!, deleted: s.deleted, editedHere: s.updatedAt.getTime() - s.createdAt.getTime() > 1000, scheduleId: s.scheduleId, status: s.status }));
  const notFound = new Set<string>();
  for (const sqId of planVanished(scoped, remoteIds, notFound).toCheck.slice(0, VANISH_CHECK_CAP)) {
    try {
      await square.retrieveScheduledShift(sqId);
    } catch (e) {
      if (e instanceof SquareApiError && e.status === 404) notFound.add(sqId); // anything else: leave it, try next pull
    }
  }
  const vanished = planVanished(scoped, remoteIds, notFound);
  await removeShifts([...vanished.purge, ...vanished.removed], actor);
  const removed: ImportReport["removed"] = vanished.removed.map((id) => {
    const row = scoped.find((s) => s.id === id)!;
    touched.add(row.scheduleId);
    return { localId: id, squareShiftId: row.squareShiftId };
  });
  const unlinked: ImportReport["unlinked"] = [];
  for (const id of vanished.unlink) {
    const row = scoped.find((s) => s.id === id)!;
    await db
      .update(schema.shifts)
      .set({
        squareShiftId: null,
        squareVersion: null,
        publishedAt: null,
        status: nextShiftStatus(row.status, { type: "gone_from_square" }),
        updatedAt: now,
        ...stamp(actor),
      })
      .where(eq(schema.shifts.id, id));
    unlinked.push({ localId: id, squareShiftId: row.squareShiftId });
    touched.add(row.scheduleId);
  }
  for (const id of touched) await recomputeWarnings(id);

  const jobs = await db.select().from(schema.jobs);
  const title = new Map(jobs.map((j) => [j.id, j.title]));
  const grouped = new Map<string, { job: string; count: number; reason: string }>();
  for (const s of plan.skipped) {
    const key = `${s.jobId}|${s.reason}`;
    const g = grouped.get(key) ?? { job: title.get(s.jobId) ?? s.jobId, count: 0, reason: s.reason };
    g.count++;
    grouped.set(key, g);
  }

  return {
    inserted: plan.insert.length,
    updated: plan.update.length,
    unchanged: plan.unchanged,
    conflicts: plan.conflicts,
    keptHere: plan.keptHere,
    healed: plan.heal.length,
    moved: plan.moved.length,
    unlinked,
    purged: vanished.purge.length,
    removed,
    skipped: [...grouped.values()],
    unknownPeople,
    squareEnv: square.env,
  };
}

/**
 * "Use Square's version" on one shift: throw away the app's unpublished change and
 * copy Square's current copy onto the row. Read-only against Square. The row keeps
 * its area; status follows Square's own state, so a later publish sends nothing.
 */
export async function useSquareVersion(localId: string, client?: SquareClient, actor: Actor = "Use Square's version") {
  const db = await getDb();
  const [shift] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, localId));
  if (!shift) throw new Error("Shift not found");
  if (!shift.squareShiftId) throw new Error("This shift was never sent to Square, so Square has no version of it");
  const square = client ?? readClient();
  const r = (await square.retrieveScheduledShift(shift.squareShiftId)).scheduled_shift;
  if (!r) throw new Error(`Square has no shift ${shift.squareShiftId} — it may have been deleted there`);
  const d = r.draft_shift_details ?? r.published_shift_details;
  if (!d) throw new Error("Square returned the shift with no details");
  const known = new Set((await db.select({ id: schema.employees.id }).from(schema.employees)).map((e) => e.id));
  const status: ImportStatus = statusFromSquare(
    !!r.published_shift_details,
    !!r.published_shift_details && SAME(r.draft_shift_details ?? r.published_shift_details, r.published_shift_details),
  );
  const now = new Date();
  await db
    .update(schema.shifts)
    .set({
      employeeId: d.team_member_id && known.has(d.team_member_id) ? d.team_member_id : null,
      squareJobId: d.job_id,
      startAt: new Date(d.start_at),
      endAt: new Date(d.end_at),
      note: d.notes ?? null,
      deleted: !!d.is_deleted,
      status: nextShiftStatus(shift.status, { type: "pulled_from_square", squareStatus: status }),
      squareVersion: r.version ?? null,
      updatedAt: now,
      createdAt: now, // resets the "edited here" clock: this row now matches Square
      ...stamp(actor),
    })
    .where(eq(schema.shifts.id, localId));
  await recomputeWarnings(shift.scheduleId);
  return { ok: true as const, squareEnv: square.env };
}

/**
 * Background pull (worker, hourly): this week + the next `weeks - 1` for every real
 * location that has work areas, so pages stay current even if nobody presses
 * "Pull from Square". Same rules as the button — read-only against Square, local
 * unpublished edits are kept and reported as conflicts. One location failing never
 * stops the others.
 */
export type PullWeek = { location: string; weekStart: string; inserted?: number; updated?: number; conflicts?: number; keptHere?: number; healed?: number; moved?: number; unlinked?: number; purged?: number; removed?: number; error?: string };

/** Every failed location-week of one pull, in full, or null when all of them worked. */
export function pullProblem(weeks: PullWeek[]): string | null {
  const failed = weeks.filter((w) => w.error);
  if (failed.length === 0) return null;
  return `${failed.length} of ${weeks.length} location-weeks failed. ` + failed.map((w) => `${w.location}, week of ${w.weekStart}: ${w.error}`).join(" | ");
}

/**
 * The worker's pull, recorded in sync_runs (kind "pull") with every location-week's
 * result. One failed location-week makes the run an error, with its full reason:
 * the other weeks still pulled, and the alarm needs to see the one that did not.
 */
export function runPull(opts: { weeks?: number; now?: Date; client?: SquareClient } = {}): Promise<PullWeek[]> {
  return recordRun("pull", () => pullUpcomingFromSquare(opts), pullProblem);
}

export async function pullUpcomingFromSquare(opts: { weeks?: number; now?: Date; client?: SquareClient } = {}) {
  const db = await getDb();
  const weeks = opts.weeks ?? 4;
  const now = opts.now ?? new Date();
  const areaLocs = await db
    .selectDistinct({ id: schema.workAreas.locationId })
    .from(schema.workAreas)
    .where(eq(schema.workAreas.archived, false));
  const ids = areaLocs.map((r) => r.id).filter((id) => !id.startsWith("DEMO_"));
  const locs = ids.length ? await db.select().from(schema.locations).where(inArray(schema.locations.id, ids)) : [];
  const out: PullWeek[] = [];
  for (const loc of locs) {
    const first = weekStartOf(utcToLocalDate(now, loc.timezone));
    for (let w = 0; w < weeks; w++) {
      const weekStart = addDaysStr(first, 7 * w);
      try {
        const r = await importFromSquare({ locationId: loc.id, weekStart, client: opts.client });
        out.push({ location: loc.name, weekStart, inserted: r.inserted, updated: r.updated, conflicts: r.conflicts.length, keptHere: r.keptHere.length, healed: r.healed, moved: r.moved, unlinked: r.unlinked.length, purged: r.purged, removed: r.removed.length });
      } catch (e) {
        out.push({ location: loc.name, weekStart, error: fullError(e) });
      }
    }
  }
  return out;
}

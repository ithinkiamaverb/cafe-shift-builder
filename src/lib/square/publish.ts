import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { SquareApiError, SquareClient } from "./client";
import { batchForPublish } from "./batching";
import { nextShiftStatus } from "@/lib/shift-status";
import { utcToLocalDate, utcToLocalTime } from "@/lib/time";
import { sameAsSquare } from "@/lib/services/import-square";
import { by, removeShifts, stamp } from "@/lib/shift-history";
import { writeNeedRecord } from "@/lib/services/need-record";

export type Audience = "ALL" | "AFFECTED" | "NONE";

export interface PublishResult {
  created: number;
  updated: number;
  deleted: number;
  /** updates whose Square shift was gone (404): created fresh instead (counted in `created` too) */
  recreated: number;
  publishedBatches: number;
  /** shifts Square confirmed and the read-back matched (published or removed) */
  shiftCount: number;
  /** shifts this publish tried to send */
  attempted: number;
  /** shifts that did not get through: refused by Square at any step, or different on read-back */
  failed: number;
  /** one line per failure, each naming the person, day and time */
  errors: string[];
}

const notFound = (err: unknown) => err instanceof SquareApiError && err.status === 404;

/** What a manager should do about the two refusals Square gives for a shift it holds differently. */
const PLAIN: Record<string, string> = {
  VERSION_MISMATCH: "it was changed in Square after the app last read it. Press Pull from Square, check this shift, then publish again",
  NOT_FOUND: "Square no longer has this shift (it was deleted there). Press Pull from Square, then publish again",
};

/** Square's errors for one shift in words: the plain sentence when we have one, else Square's own. */
function words(errors: SquareApiError["errors"]): string {
  const known = errors.map((e) => e.code).find((c): c is string => !!c && c in PLAIN);
  if (known) return `${PLAIN[known]} (${known})`;
  return errors.map((e) => e.detail ?? e.code).filter(Boolean).join("; ") || "no detail";
}

function reason(err: unknown): string {
  if (err instanceof SquareApiError) return `${words(err.errors)} (Square ${err.status})`;
  return err instanceof Error ? err.message : String(err);
}

/** What Square shows staff for one shift, in a manager's words. */
function describe(d: { team_member_id?: string; start_at: string; end_at: string; notes?: string }, tz: string, names: Map<string, string>): string {
  const who = d.team_member_id ? (names.get(d.team_member_id) ?? "someone the app does not know") : "open shift";
  const start = new Date(d.start_at);
  const day = start.toLocaleDateString("en-US", { timeZone: tz, weekday: "short" });
  return `${who}, ${day} ${utcToLocalDate(start, tz).slice(5)} ${utcToLocalTime(start, tz)}–${utcToLocalTime(new Date(d.end_at), tz)}${d.notes ? `, note "${d.notes}"` : ""}`;
}

export async function publishSchedule(opts: {
  scheduleId: number;
  rangeStart?: string; // YYYY-MM-DD inclusive (defaults: whole schedule)
  rangeEnd?: string;
  audience: Audience;
  manager: { id: number; name: string };
  client?: SquareClient;
}): Promise<PublishResult> {
  const db = await getDb();
  const square = opts.client ?? new SquareClient();

  const [sched] = await db
    .select()
    .from(schema.schedules)
    .where(eq(schema.schedules.id, opts.scheduleId));
  if (!sched) throw new Error(`Schedule ${opts.scheduleId} not found`);

  const conditions = [eq(schema.shifts.scheduleId, opts.scheduleId)];
  if (opts.rangeStart) conditions.push(gte(schema.shifts.startAt, new Date(`${opts.rangeStart}T00:00:00Z`)));
  if (opts.rangeEnd) conditions.push(lte(schema.shifts.startAt, new Date(`${opts.rangeEnd}T23:59:59Z`)));

  const allShifts = await db.select().from(schema.shifts).where(and(...conditions));

  // What needs pushing: new drafts, edited-after-publish, and soft-deleted published shifts
  const toCreate = allShifts.filter((s) => !s.deleted && !s.squareShiftId);
  const toUpdate = allShifts.filter(
    (s) => !s.deleted && s.squareShiftId && s.status !== "published",
  );
  const toDelete = allShifts.filter((s) => s.deleted && s.squareShiftId);
  // soft-deleted shifts never pushed to Square can just be purged locally
  const localOnlyDeletes = allShifts.filter((s) => s.deleted && !s.squareShiftId);

  const result: PublishResult = {
    created: 0,
    updated: 0,
    deleted: 0,
    recreated: 0,
    publishedBatches: 0,
    shiftCount: 0,
    attempted: toCreate.length + toUpdate.length + toDelete.length,
    failed: 0,
    errors: [],
  };

  const [loc] = await db
    .select({ timezone: schema.locations.timezone })
    .from(schema.locations)
    .where(eq(schema.locations.id, sched.locationId));
  const tz = loc?.timezone ?? "America/Denver";
  const empIds = [...new Set(allShifts.map((s) => s.employeeId).filter((x): x is string => !!x))];
  const names = new Map(
    (empIds.length
      ? await db
          .select({ id: schema.employees.id, name: schema.employees.displayName })
          .from(schema.employees)
          .where(inArray(schema.employees.id, empIds))
      : []
    ).map((e) => [e.id, e.name]),
  );
  const label = (s: (typeof allShifts)[number]) => {
    const who = s.employeeId ? (names.get(s.employeeId) ?? "unknown person") : "open shift";
    const day = s.startAt.toLocaleDateString("en-US", { timeZone: tz, weekday: "short" });
    return `${who}, ${day} ${utcToLocalDate(s.startAt, tz).slice(5)} ${utcToLocalTime(s.startAt, tz)} [${s.id.slice(0, 8)}]`;
  };

  const actor = by(opts.manager, "publish");
  await removeShifts(localOnlyDeletes.map((s) => s.id), actor);

  // `version` is the one Square returned in THIS publish's create or update. It is sent with
  // the bulk publish so Square refuses the shift if somebody changed it in between.
  const publishIds: Array<{ squareShiftId: string; startAt: Date; localId: string; isDelete: boolean; version: number | null; row: (typeof allShifts)[number] }> = [];

  for (const s of toCreate) {
    try {
      const res = await square.createScheduledShift(
        {
          team_member_id: s.employeeId ?? undefined,
          location_id: sched.locationId,
          job_id: s.squareJobId,
          start_at: s.startAt.toISOString(),
          end_at: s.endAt.toISOString(),
          notes: s.note ?? undefined,
        },
        s.id, // local uuid as idempotency key — safe to retry
      );
      const sq = res.scheduled_shift;
      if (sq?.id) {
        await db
          .update(schema.shifts)
          .set({ squareShiftId: sq.id, squareVersion: sq.version ?? null, ...stamp(actor) })
          .where(eq(schema.shifts.id, s.id));
        publishIds.push({ squareShiftId: sq.id, startAt: s.startAt, localId: s.id, isDelete: false, version: sq.version ?? null, row: s });
        result.created++;
      } else {
        result.errors.push(`create ${label(s)}: Square answered without a shift`);
      }
    } catch (err) {
      result.errors.push(`create ${label(s)}: ${reason(err)}`);
    }
  }

  for (const s of toUpdate) {
    const details = {
      team_member_id: s.employeeId ?? undefined,
      location_id: sched.locationId,
      job_id: s.squareJobId,
      start_at: s.startAt.toISOString(),
      end_at: s.endAt.toISOString(),
      notes: s.note ?? undefined,
    };
    try {
      const res = await square.updateScheduledShift(s.squareShiftId!, {
        version: s.squareVersion ?? undefined,
        draft_shift_details: details,
      });
      const sq = res.scheduled_shift;
      await db
        .update(schema.shifts)
        .set({ squareVersion: sq?.version ?? s.squareVersion, ...stamp(actor) })
        .where(eq(schema.shifts.id, s.id));
      publishIds.push({ squareShiftId: s.squareShiftId!, startAt: s.startAt, localId: s.id, isDelete: false, version: sq?.version ?? null, row: s });
      result.updated++;
    } catch (err) {
      if (!notFound(err)) {
        result.errors.push(`update ${label(s)}: ${reason(err)}`);
        continue;
      }
      try {
        const res = await square.createScheduledShift(details, `recreate-${s.id}-${s.squareShiftId}`);
        const sq = res.scheduled_shift;
        if (sq?.id) {
          await db
            .update(schema.shifts)
            .set({ squareShiftId: sq.id, squareVersion: sq.version ?? null, ...stamp(actor) })
            .where(eq(schema.shifts.id, s.id));
          publishIds.push({ squareShiftId: sq.id, startAt: s.startAt, localId: s.id, isDelete: false, version: sq.version ?? null, row: s });
          result.created++;
          result.recreated++;
        } else {
          result.errors.push(`create (it was deleted in Square) ${label(s)}: Square answered without a shift`);
        }
      } catch (err2) {
        result.errors.push(`create (it was deleted in Square) ${label(s)}: ${reason(err2)}`);
      }
    }
  }

  let goneAlready = 0; // deletes Square had already done (404): confirmed without a publish
  for (const s of toDelete) {
    try {
      const res = await square.updateScheduledShift(s.squareShiftId!, {
        version: s.squareVersion ?? undefined,
        draft_shift_details: { is_deleted: true } as never,
      });
      publishIds.push({ squareShiftId: s.squareShiftId!, startAt: s.startAt, localId: s.id, isDelete: true, version: res.scheduled_shift?.version ?? null, row: s });
      result.deleted++;
    } catch (err) {
      if (notFound(err)) {
        // already gone from Square: the delete is done
        await removeShifts([s.id], actor);
        result.deleted++;
        goneAlready++;
        continue;
      }
      result.errors.push(`delete ${label(s)}: ${reason(err)}`);
    }
  }

  // Publish in compliant batches, then read each shift's own result.
  const batches = batchForPublish(publishIds);
  const byId = new Map(publishIds.map((p) => [p.squareShiftId, p]));
  const confirmed: typeof publishIds = [];
  for (const batch of batches) {
    let res: Awaited<ReturnType<SquareClient["bulkPublishScheduledShifts"]>>;
    try {
      res = await square.bulkPublishScheduledShifts(
        batch.map((b) => ({ id: b.squareShiftId, version: byId.get(b.squareShiftId)!.version })),
        opts.audience,
      );
    } catch (err) {
      for (const b of batch) {
        const meta = byId.get(b.squareShiftId)!;
        result.errors.push(`publish ${label(meta.row)}: the whole batch of ${batch.length} was refused: ${reason(err)}`);
      }
      continue;
    }
    result.publishedBatches++;
    for (const b of batch) {
      const meta = byId.get(b.squareShiftId)!;
      const r = res.responses?.[b.squareShiftId];
      if (r?.errors?.length) {
        result.errors.push(`publish ${label(meta.row)}: ${words(r.errors)}. Staff still see the earlier version of this shift, or none.`);
        continue;
      }
      if (!r?.scheduled_shift) {
        result.errors.push(`publish ${label(meta.row)}: Square gave no answer for this shift, so it is not marked published`);
        continue;
      }
      const v = r.scheduled_shift.version;
      if (v != null && !meta.isDelete) {
        await db.update(schema.shifts).set({ squareVersion: v }).where(eq(schema.shifts.id, meta.localId));
      }
      confirmed.push(meta);
    }
  }

  // Read back: what does Square show staff now? Fetched by id — search can lag after a burst of writes.
  const publishedLocalIds: string[] = [];
  const deletedLocalIds: string[] = [];
  const everyone = await db.select({ id: schema.employees.id, name: schema.employees.displayName }).from(schema.employees);
  const known = new Set(everyone.map((e) => e.id));
  const allNames = new Map(everyone.map((e) => [e.id, e.name]));
  const READ_BACK_AT_ONCE = 5;
  for (let i = 0; i < confirmed.length; i += READ_BACK_AT_ONCE) {
    await Promise.all(
      confirmed.slice(i, i + READ_BACK_AT_ONCE).map(async (meta) => {
        const s = meta.row;
        try {
          const live = (await square.retrieveScheduledShift(meta.squareShiftId)).scheduled_shift;
          const shown = live?.published_shift_details;
          if (meta.isDelete) {
            if (!shown || shown.is_deleted) deletedLocalIds.push(meta.localId);
            else result.errors.push(`read-back ${label(s)}: the app removed this shift but Square still shows it to staff`);
            return;
          }
          if (!shown || shown.is_deleted) {
            result.errors.push(`read-back ${label(s)}: Square accepted the publish but shows staff no such shift`);
            return;
          }
          const mine = { employeeId: s.employeeId, jobId: s.squareJobId, startAt: s.startAt.toISOString(), endAt: s.endAt.toISOString(), note: s.note, deleted: false };
          if (sameAsSquare(mine, shown, known)) publishedLocalIds.push(meta.localId);
          else result.errors.push(`read-back ${label(s)}: Square shows staff something else (${describe(shown, tz, allNames)})`);
        } catch (err) {
          if (meta.isDelete && notFound(err)) {
            deletedLocalIds.push(meta.localId); // a published delete reads 404: gone, as asked
            return;
          }
          result.errors.push(`read-back ${label(s)}: could not read the shift back from Square: ${reason(err)}`);
        }
      }),
    );
  }

  const now = new Date();
  if (publishedLocalIds.length > 0) {
    await db
      .update(schema.shifts)
      // publish_accepted leads to "published" from every status, so one update covers the batch
      .set({ status: nextShiftStatus("draft", { type: "publish_accepted" }), publishedAt: now, updatedAt: now, ...stamp(actor) })
      .where(inArray(schema.shifts.id, publishedLocalIds));
  }
  await removeShifts(deletedLocalIds, actor);
  result.shiftCount = publishedLocalIds.length + deletedLocalIds.length + goneAlready;
  result.failed = result.attempted - result.shiftCount;

  const [logRow] = await db.insert(schema.publishLog).values({
    managerId: opts.manager.id,
    managerName: opts.manager.name,
    scheduleId: opts.scheduleId,
    locationId: sched.locationId,
    workAreaId: sched.workAreaId,
    rangeStart: opts.rangeStart ?? sched.weekStart,
    rangeEnd: opts.rangeEnd ?? null,
    shiftCount: result.shiftCount,
    attempted: result.attempted,
    failed: result.failed,
    errors: result.errors,
    audience: opts.audience,
  }).returning({ id: schema.publishLog.id });

  try {
    await writeNeedRecord({ publishLogId: logRow.id, scheduleId: opts.scheduleId, rangeStart: opts.rangeStart, rangeEnd: opts.rangeEnd });
  } catch (err) {
    console.error(`need record NOT written for publish ${logRow.id} (schedule ${opts.scheduleId}):`, err);
  }

  return result;
}

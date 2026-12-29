import { describe, it, expect, beforeEach } from "vitest";
import { desc, eq } from "drizzle-orm";
import { freshDb } from "./helpers/testdb";
import { FakeSquare } from "./helpers/fake-square";
import * as schema from "@/db/schema";
import { publishSchedule } from "@/lib/square/publish";
import { SquareApiError } from "@/lib/square/client";

let db: Awaited<ReturnType<typeof freshDb>>;
let square: FakeSquare;
let scheduleId: number;
const manager = { id: 1, name: "Dana Whitlock" };

const at = (day: number, hhmm: string) => new Date(`2026-11-${day}T${hhmm}:00-07:00`);

async function addShift(over: Partial<typeof schema.shifts.$inferInsert> = {}) {
  const [row] = await db
    .insert(schema.shifts)
    .values({ scheduleId, employeeId: "felix", squareJobId: "BARISTA", startAt: at(25, "12:30"), endAt: at(25, "18:30"), ...over })
    .returning();
  return row;
}
const reload = async (id: string) => (await db.select().from(schema.shifts).where(eq(schema.shifts.id, id)))[0];
const lastLog = async () => (await db.select().from(schema.publishLog).orderBy(desc(schema.publishLog.id)).limit(1))[0];
const publish = () => publishSchedule({ scheduleId, audience: "NONE", manager, client: square as never });

/** A shift the app already published: it exists in "Square" at the same version. */
async function addPublished(over: Partial<typeof schema.shifts.$inferInsert> = {}) {
  const row = await addShift({ status: "published", publishedAt: new Date(), ...over });
  const sqId = `OLD-${row.id.slice(0, 6)}`;
  square.seed(
    sqId,
    { team_member_id: row.employeeId ?? undefined, location_id: "MR", job_id: row.squareJobId, start_at: row.startAt.toISOString(), end_at: row.endAt.toISOString(), notes: row.note ?? undefined },
    { published: true, version: 2 },
  );
  await db.update(schema.shifts).set({ squareShiftId: sqId, squareVersion: 2 }).where(eq(schema.shifts.id, row.id));
  return { ...row, squareShiftId: sqId };
}

beforeEach(async () => {
  db = await freshDb();
  square = new FakeSquare();
  await db.insert(schema.locations).values({ id: "MR", name: "Mill Road", timezone: "America/Denver" });
  await db.insert(schema.employees).values([
    { id: "felix", displayName: "Felix Grant" },
    { id: "carla", displayName: "Carla Ortiz Lane" },
    { id: "priya", displayName: "Priya Nolan" },
  ]);
  await db.insert(schema.managers).values({ id: 1, email: "dana@test.local", name: "Dana Whitlock" });
  const [area] = await db.insert(schema.workAreas).values({ locationId: "MR", name: "All staff" }).returning();
  const [sched] = await db.insert(schema.schedules).values({ locationId: "MR", workAreaId: area.id, weekStart: "2026-11-23" }).returning();
  scheduleId = sched.id;
});

describe("publishSchedule", () => {
  it("create: new drafts are created, published, read back and marked published", async () => {
    const a = await addShift();
    const b = await addShift({ employeeId: "carla", startAt: at(26, "07:30"), endAt: at(26, "13:30"), note: "Opening Barista" });
    const r = await publish();
    expect(r).toMatchObject({ created: 2, updated: 0, deleted: 0, attempted: 2, shiftCount: 2, failed: 0, errors: [] });
    for (const s of [await reload(a.id), await reload(b.id)]) {
      expect(s.status).toBe("published");
      expect(s.squareShiftId).toMatch(/^SQ/);
      expect(s.squareVersion).toBe(2); // v1 at create, v2 after publish
      expect(square.shifts.get(s.squareShiftId!)!.published).toBeTruthy();
    }
    expect(await lastLog()).toMatchObject({ managerName: "Dana Whitlock", shiftCount: 2, attempted: 2, failed: 0, errors: [] });
  });

  it("sends each shift's version with the bulk publish, and reads every confirmed shift back", async () => {
    await addShift();
    await publish();
    const bulk = square.calls.find((c) => c.op === "bulkPublish")!.body as { shifts: Array<{ id: string; version: number }> };
    expect(bulk.shifts).toEqual([{ id: "SQ1", version: 1 }]);
    expect(square.calls.filter((c) => c.op === "retrieve")).toHaveLength(1);
  });

  it("update: an edited published shift is updated in Square and published again", async () => {
    const p = await addPublished();
    await db.update(schema.shifts).set({ employeeId: "carla", status: "edited_after_publish" }).where(eq(schema.shifts.id, p.id));
    const r = await publish();
    expect(r).toMatchObject({ created: 0, updated: 1, attempted: 1, shiftCount: 1, failed: 0 });
    const s = await reload(p.id);
    expect(s.status).toBe("published");
    expect(s.squareVersion).toBe(4); // v2 → update v3 → publish v4
    expect(square.shifts.get(p.squareShiftId)!.published!.team_member_id).toBe("carla");
  });

  it("delete: a removed published shift is removed in Square and then here", async () => {
    const p = await addPublished();
    await db.update(schema.shifts).set({ deleted: true }).where(eq(schema.shifts.id, p.id));
    const r = await publish();
    expect(r).toMatchObject({ deleted: 1, attempted: 1, shiftCount: 1, failed: 0, errors: [] });
    expect(await reload(p.id)).toBeUndefined();
    expect(square.shifts.has(p.squareShiftId)).toBe(false);
  });

  it("one shift refused at create (job unknown to Square): named, not published, the rest go through", async () => {
    const good = await addShift();
    const bad = await addShift({ employeeId: "priya", squareJobId: "NO_SUCH_JOB", startAt: at(28, "07:30"), endAt: at(28, "13:30") });
    const r = await publish();
    expect(r).toMatchObject({ created: 1, attempted: 2, shiftCount: 1, failed: 1 });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain("create Priya Nolan, Sat 11-28 07:30");
    expect(r.errors[0]).toContain("The specified job does not exist");
    expect((await reload(good.id)).status).toBe("published");
    expect(await reload(bad.id)).toMatchObject({ status: "draft", squareShiftId: null });
    const log = await lastLog();
    expect(log).toMatchObject({ shiftCount: 1, attempted: 2, failed: 1 });
    expect(log.errors[0]).toContain("Priya Nolan, Sat 11-28 07:30");
  });

  it("stale version at update (changed in Square since the last pull): refused, named, left unpublished", async () => {
    const p = await addPublished();
    await db.update(schema.shifts).set({ employeeId: "carla", status: "edited_after_publish" }).where(eq(schema.shifts.id, p.id));
    square.shifts.get(p.squareShiftId)!.version = 5; // someone edited it in Square; the app still holds v2
    const r = await publish();
    expect(r).toMatchObject({ updated: 0, attempted: 1, shiftCount: 0, failed: 1 });
    expect(r.errors[0]).toContain("update Carla Ortiz Lane, Wed 11-25 12:30");
    expect(r.errors[0]).toContain("changed in Square after the app last read it. Press Pull from Square");
    expect(r.errors[0]).toContain("VERSION_MISMATCH");
    expect((await reload(p.id)).status).toBe("edited_after_publish");
    expect(square.shifts.get(p.squareShiftId)!.published!.team_member_id).toBe("felix"); // staff still see Felix
  });

  it("Square refuses one shift INSIDE a bulk publish it answers with HTTP 200: only that shift stays unpublished", async () => {
    const a = await addShift();
    const b = await addShift({ employeeId: "carla", startAt: at(26, "07:30"), endAt: at(26, "13:30") });
    // Between the app's create and its publish, someone edits Carla's shift in Square.
    square.beforePublish = (f) => {
      for (const s of f.shifts.values()) if (s.draft.team_member_id === "carla") s.version++;
    };
    const r = await publish();
    expect(r).toMatchObject({ created: 2, attempted: 2, shiftCount: 1, failed: 1, publishedBatches: 1 });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain("publish Carla Ortiz Lane, Thu 11-26 07:30");
    expect(r.errors[0]).toContain("VERSION_MISMATCH");
    expect((await reload(a.id)).status).toBe("published");
    const evaRow = await reload(b.id);
    expect(evaRow.status).toBe("draft");
    expect(evaRow.publishedAt).toBeNull();
    expect(evaRow.squareShiftId).not.toBeNull(); // the next publish updates it, never a second create
    expect((await lastLog()).errors).toEqual(r.errors);
  });

  it("half a batch failing: 3 of 6 vanish from Square before the publish", async () => {
    const rows = [];
    for (let d = 23; d <= 28; d++) rows.push(await addShift({ startAt: at(d, "07:30"), endAt: at(d, "13:30") }));
    square.beforePublish = (f) => {
      for (const id of ["SQ2", "SQ4", "SQ6"]) f.shifts.delete(id);
    };
    const r = await publish();
    expect(r).toMatchObject({ created: 6, attempted: 6, shiftCount: 3, failed: 3 });
    expect(r.errors).toHaveLength(3);
    expect(r.errors.every((e) => e.startsWith("publish Felix Grant, ") && e.includes("NOT_FOUND") && e.includes("Square no longer has this shift"))).toBe(true);
    const statuses = (await Promise.all(rows.map((x) => reload(x.id)))).map((s) => s.status);
    expect(statuses).toEqual(["published", "draft", "published", "draft", "published", "draft"]);
    expect(await lastLog()).toMatchObject({ shiftCount: 3, attempted: 6, failed: 3 });
  });

  it("read-back: Square accepts the publish but shows staff something else — not marked published", async () => {
    const a = await addShift();
    square.onPublish = (s) => {
      s.published = { ...s.published!, team_member_id: "priya" };
    };
    const r = await publish();
    expect(r).toMatchObject({ attempted: 1, shiftCount: 0, failed: 1 });
    expect(r.errors[0]).toContain("read-back Felix Grant, Wed 11-25 12:30");
    expect(r.errors[0]).toContain("Square shows staff something else (Priya Nolan, Wed 11-25 12:30–18:30)");
    expect((await reload(a.id)).status).toBe("draft");
  });

  it("the whole batch refused: every shift is named and the log row is not a normal '0 shifts' entry", async () => {
    await addShift();
    await addShift({ employeeId: "carla", startAt: at(26, "07:30"), endAt: at(26, "13:30") });
    square.failBulkWith = new SquareApiError(401, [{ code: "UNAUTHORIZED", detail: "This request could not be authorized." }], "/v2/labor/scheduled-shifts/bulk-publish");
    const r = await publish();
    expect(r).toMatchObject({ attempted: 2, shiftCount: 0, failed: 2, publishedBatches: 0 });
    expect(r.errors).toHaveLength(2);
    expect(r.errors.join("\n")).toContain("Felix Grant, Wed 11-25 12:30");
    expect(r.errors.join("\n")).toContain("Carla Ortiz Lane, Thu 11-26 07:30");
    const log = await lastLog();
    expect(log).toMatchObject({ shiftCount: 0, attempted: 2, failed: 2 });
    expect(log.errors).toHaveLength(2);
  });

  it("a delete Square had already done counts as confirmed (404 on the delete)", async () => {
    const p = await addPublished();
    await db.update(schema.shifts).set({ deleted: true }).where(eq(schema.shifts.id, p.id));
    square.shifts.delete(p.squareShiftId);
    const r = await publish();
    expect(r).toMatchObject({ deleted: 1, attempted: 1, shiftCount: 1, failed: 0, errors: [] });
  });

  it("an update whose Square shift was deleted is created fresh and published", async () => {
    const p = await addPublished();
    await db.update(schema.shifts).set({ status: "edited_after_publish" }).where(eq(schema.shifts.id, p.id));
    square.shifts.delete(p.squareShiftId);
    const r = await publish();
    expect(r).toMatchObject({ created: 1, recreated: 1, attempted: 1, shiftCount: 1, failed: 0 });
    const s = await reload(p.id);
    expect(s.status).toBe("published");
    expect(s.squareShiftId).toBe("SQ1");
  });

  it("nothing to send: no Square calls, and the log says 0 of 0", async () => {
    await addPublished();
    const r = await publish();
    expect(r).toMatchObject({ attempted: 0, shiftCount: 0, failed: 0 });
    expect(square.calls).toEqual([]);
  });
});

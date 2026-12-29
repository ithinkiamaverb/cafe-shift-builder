import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { asc, eq } from "drizzle-orm";
import { freshDb } from "./helpers/testdb";
import * as schema from "@/db/schema";
import { describeChange, removeShifts, stamp, type HistoryEntry } from "@/lib/shift-history";

let db: Awaited<ReturnType<typeof freshDb>>;
let scheduleId: number;
const TZ = "America/Denver";
const at = (day: number, hhmm: string) => new Date(`2026-11-${day}T${hhmm}:00-07:00`);
const history = (shiftId: string) => db.select().from(schema.shiftHistory).where(eq(schema.shiftHistory.shiftId, shiftId)).orderBy(asc(schema.shiftHistory.id));
const says = async (shiftId: string) => (await history(shiftId)).map((h) => `${h.actor ?? "?"}: ${describeChange(h as HistoryEntry, TZ, (id) => ({ BARISTA: "Barista", LEAD: "Lead" })[id] ?? id)}`);

beforeEach(async () => {
  db = await freshDb();
  await db.insert(schema.locations).values({ id: "HS", name: "Harbor Street", timezone: TZ });
  await db.insert(schema.employees).values([
    { id: "priya", displayName: "Priya Nolan" },
    { id: "owen", displayName: "Owen Marsh" },
  ]);
  const [area] = await db.insert(schema.workAreas).values({ locationId: "HS", name: "Café" }).returning();
  const [sched] = await db.insert(schema.schedules).values({ locationId: "HS", workAreaId: area.id, weekStart: "2026-11-16" }).returning();
  scheduleId = sched.id;
});

const create = async (actor: string | null = "Dana Whitlock") =>
  (
    await db
      .insert(schema.shifts)
      .values({ scheduleId, employeeId: "priya", squareJobId: "BARISTA", startAt: at(18, "09:30"), endAt: at(18, "15:30"), ...(actor ? stamp(actor) : {}) })
      .returning()
  )[0];

describe("the shift history trigger", () => {
  it("records who created a shift, and what it was", async () => {
    const s = await create();
    expect(await says(s.id)).toEqual(["Dana Whitlock: created: Wed 11/18 9:30a–3:30p Priya Nolan"]);
  });

  it("records who changed the person, with before and after", async () => {
    const s = await create("Alex");
    await db.update(schema.shifts).set({ employeeId: null, status: "edited_after_publish", ...stamp("Dana Whitlock") }).where(eq(schema.shifts.id, s.id));
    const rows = await history(s.id);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ actor: "Dana Whitlock", action: "changed", changed: ["employee_id", "status"] });
    expect(rows[1].before).toMatchObject({ employee_id: "priya", employee_name: "Priya Nolan" });
    expect(rows[1].after).toMatchObject({ employee_id: null, employee_name: null });
    expect((await says(s.id))[1]).toBe("Dana Whitlock: person: Priya Nolan → open shift · status: draft (staff do not see it) → changed since publish");
  });

  it("describes a time, job, break and note change", async () => {
    const s = await create();
    await db.update(schema.shifts).set({ startAt: at(18, "10:00"), squareJobId: "LEAD", breakMin: 30, note: "Opening Barista", ...stamp("Alex") }).where(eq(schema.shifts.id, s.id));
    expect((await says(s.id))[1]).toBe('Alex: time: Wed 11/18 9:30a–3:30p → 10a–3:30p · job: Barista → Lead · break: 0 → 30 min · note: none → "Opening Barista"');
  });

  it("a write that changes nothing a person could notice adds no row (warnings, slot link, version)", async () => {
    const s = await create();
    await db.update(schema.shifts).set({ warnings: [{ x: 1 }], squareVersion: 4, updatedAt: new Date() }).where(eq(schema.shifts.id, s.id));
    expect(await history(s.id)).toHaveLength(1);
  });

  it("a change that did not say who is recorded with no name — never under the last person's", async () => {
    const s = await create("Dana Whitlock");
    await db.update(schema.shifts).set({ employeeId: "owen" }).where(eq(schema.shifts.id, s.id)); // e.g. a direct database edit
    const rows = await history(s.id);
    expect(rows[1].actor).toBeNull();
    expect(rows[1].changed).toEqual(["employee_id"]);
  });

  it("a soft delete, then the delete for good, are both recorded under the right names", async () => {
    const s = await create();
    await db.update(schema.shifts).set({ deleted: true, status: "edited_after_publish", ...stamp("Dana Whitlock") }).where(eq(schema.shifts.id, s.id));
    await removeShifts([s.id], "Dana Whitlock (publish)");
    expect(await db.select().from(schema.shifts)).toHaveLength(0);
    expect(await says(s.id)).toEqual([
      "Dana Whitlock: created: Wed 11/18 9:30a–3:30p Priya Nolan",
      "Dana Whitlock: removed (staff lose it at the next publish)",
      "Dana Whitlock (publish): deleted for good: Wed 11/18 9:30a–3:30p Priya Nolan",
    ]);
  });

  it("history outlives the shift and the schedule", async () => {
    const s = await create();
    await db.delete(schema.schedules).where(eq(schema.schedules.id, scheduleId)); // cascades to shifts
    const rows = await history(s.id);
    expect(rows.map((r) => r.action)).toEqual(["created", "deleted"]);
    expect(rows[1].actor).toBeNull(); // nobody stamped a cascade
  });

  it("first send to Square and losing the Square link read in words", async () => {
    const s = await create();
    await db.update(schema.shifts).set({ squareShiftId: "SQ1", status: "published", ...stamp("Alex (publish)") }).where(eq(schema.shifts.id, s.id));
    await db.update(schema.shifts).set({ squareShiftId: null, status: "draft", ...stamp("Pull from Square (automatic)") }).where(eq(schema.shifts.id, s.id));
    const lines = await says(s.id);
    expect(lines[1]).toBe("Alex (publish): status: draft (staff do not see it) → published · sent to Square for the first time");
    expect(lines[2]).toBe("Pull from Square (automatic): status: published → draft (staff do not see it) · no longer in Square (deleted there): an app-only draft again");
  });
});

// --- source guard: a new writer cannot skip the stamp ---------------------------
const SRC = join(__dirname, "..", "src");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });

describe("every writer of `shifts` says who", () => {
  // Writes that change nothing the trigger records: [file, how many such writes].
  const UNSTAMPED_OK: Record<string, number> = {
    "lib/services/schedule.ts": 1, // recomputeWarnings: warnings only
    "app/api/slots/unlink/route.ts": 1, // slot link only
    "lib/services/slots.ts": 1, // confirming an inferred match: slot link only
    "lib/square/publish.ts": 1, // version bookkeeping after a publish
    "lib/shift-history.ts": 1, // removeShifts' own delete, stamped by the update before it
  };
  for (const file of files(SRC)) {
    const text = readFileSync(file, "utf8");
    const rel = relative(SRC, file);
    const writes = (text.match(/\.(insert|update|delete)\(schema\.shifts\)/g) ?? []).length;
    if (writes === 0) continue;
    it(`${rel}: ${writes} write(s) to shifts, each stamped or listed as harmless`, () => {
      const stamped = (text.match(/stamp\(/g) ?? []).length - (rel === "lib/shift-history.ts" ? 1 : 0); // minus its own definition
      expect(stamped + (UNSTAMPED_OK[rel] ?? 0)).toBeGreaterThanOrEqual(writes);
      expect(/\.delete\(schema\.shifts\)/.test(text) && rel !== "lib/shift-history.ts").toBe(false); // deletes go through removeShifts()
    });
  }
});

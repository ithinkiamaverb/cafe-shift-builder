import { describe, it, expect, beforeEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { freshDb } from "./helpers/testdb";
import { FakeSquare } from "./helpers/fake-square";
import * as schema from "@/db/schema";
import { planOverwrites, publishOverwrites, type PendingRow } from "@/lib/services/overwrites";
import { publishSchedule } from "@/lib/square/publish";
import { importFromSquare } from "@/lib/services/import-square";
import { describeChange, stamp, type HistoryEntry } from "@/lib/shift-history";

const TZ = "America/Denver";
const at = (day: number, hhmm: string) => new Date(`2026-11-${day}T${hhmm}:00-07:00`);
const names = new Map([
  ["priya", "Priya Nolan"],
  ["owen", "Owen Marsh"],
]);
const jobs = new Map([
  ["BARISTA", "Barista"],
  ["LEAD", "Lead"],
]);
const row = (over: Partial<PendingRow> = {}): PendingRow => ({
  id: "s1",
  squareShiftId: "SQ1",
  employeeId: "priya",
  squareJobId: "BARISTA",
  startAt: at(18, "09:30"),
  endAt: at(18, "15:30"),
  breakMin: 0,
  note: null,
  status: "edited_after_publish",
  deleted: false,
  scheduleId: 1,
  ...over,
});
const shown = (over: Record<string, unknown> = {}) => ({ team_member_id: "priya", location_id: "HS", job_id: "BARISTA", start_at: at(18, "09:30").toISOString(), end_at: at(18, "15:30").toISOString(), ...over });

describe("planOverwrites", () => {
  it("names the shift whose person the app removed", () => {
    const out = planOverwrites([row({ employeeId: null })], new Map([["SQ1", shown()]]), names, jobs, TZ);
    expect(out).toEqual([{ shiftId: "s1", kind: "replace", staffSee: "Wed 11/18 9:30a–3:30p Priya Nolan", willBe: "open shift" }]);
  });
  it("a new person, a new time, a new job, a new note", () => {
    const sq = new Map([["SQ1", shown()]]);
    expect(planOverwrites([row({ employeeId: "owen" })], sq, names, jobs, TZ)[0].willBe).toBe("Owen Marsh");
    expect(planOverwrites([row({ startAt: at(18, "10:00") })], sq, names, jobs, TZ)[0].willBe).toBe("Wed 11/18 10a–3:30p Priya Nolan");
    expect(planOverwrites([row({ squareJobId: "LEAD", note: "Opening" })], sq, names, jobs, TZ)[0].willBe).toBe('job Lead, note "Opening"');
  });
  it("a shift removed in the app is listed as removed", () => {
    expect(planOverwrites([row({ deleted: true })], new Map([["SQ1", shown()]]), names, jobs, TZ)).toEqual([
      { shiftId: "s1", kind: "remove", staffSee: "Wed 11/18 9:30a–3:30p Priya Nolan", willBe: "removed" },
    ]);
  });
  it("lists nothing when staff see no such shift yet, or see exactly the app's copy", () => {
    expect(planOverwrites([row()], new Map([["SQ1", null]]), names, jobs, TZ)).toEqual([]);
    expect(planOverwrites([row()], new Map(), names, jobs, TZ)).toEqual([]);
    expect(planOverwrites([row()], new Map([["SQ1", shown()]]), names, jobs, TZ)).toEqual([]);
  });
  it("lists the shifts in time order", () => {
    const out = planOverwrites(
      [row({ id: "late", squareShiftId: "B", employeeId: null, startAt: at(20, "09:30"), endAt: at(20, "15:30") }), row({ id: "early", squareShiftId: "A", employeeId: null })],
      new Map([
        ["A", shown()],
        ["B", shown({ start_at: at(20, "09:30").toISOString(), end_at: at(20, "15:30").toISOString() })],
      ]),
      names,
      jobs,
      TZ,
    );
    expect(out.map((o) => o.shiftId)).toEqual(["early", "late"]);
  });
});

describe("with a database and a stand-in Square", () => {
  let db: Awaited<ReturnType<typeof freshDb>>;
  let square: FakeSquare;
  let scheduleId: number;
  beforeEach(async () => {
    db = await freshDb();
    square = new FakeSquare();
    await db.insert(schema.locations).values({ id: "HS", name: "Harbor Street", timezone: TZ });
    await db.insert(schema.employees).values([
      { id: "priya", displayName: "Priya Nolan" },
      { id: "owen", displayName: "Owen Marsh" },
    ]);
    await db.insert(schema.managers).values({ id: 1, email: "dana@test.local", name: "Dana Whitlock" });
    const [area] = await db.insert(schema.workAreas).values({ locationId: "HS", name: "Café" }).returning();
    const [sched] = await db.insert(schema.schedules).values({ locationId: "HS", workAreaId: area.id, weekStart: "2026-11-16" }).returning();
    scheduleId = sched.id;
  });
  const lines = async () =>
    (await db.select().from(schema.shiftHistory).orderBy(asc(schema.shiftHistory.id))).map((h) => `${h.actor ?? "?"}: ${describeChange(h as HistoryEntry, TZ)}`);

  it("publishOverwrites reads Square and names what a publish will replace; after the publish the list is empty", async () => {
    square.seed("SQ-A", shown(), { published: true, version: 2 });
    const [s] = await db
      .insert(schema.shifts)
      .values({ scheduleId, employeeId: null, squareJobId: "BARISTA", startAt: at(18, "09:30"), endAt: at(18, "15:30"), status: "edited_after_publish", squareShiftId: "SQ-A", squareVersion: 2 })
      .returning();
    const before = await publishOverwrites(scheduleId, square as never);
    expect(before.overwrites).toEqual([{ shiftId: s.id, kind: "replace", staffSee: "Wed 11/18 9:30a–3:30p Priya Nolan", willBe: "open shift" }]);
    expect(before).toMatchObject({ checked: 1, unreadable: 0, notChecked: 0 });

    await publishSchedule({ scheduleId, audience: "NONE", manager: { id: 1, name: "Dana Whitlock" }, client: square as never });
    expect((await publishOverwrites(scheduleId, square as never)).overwrites).toEqual([]);
    expect(square.shifts.get("SQ-A")!.published!.team_member_id).toBeUndefined();
  });

  it("history through the real screens: create, edit, publish — each under the right name", async () => {
    const [s] = await db.insert(schema.shifts).values({ scheduleId, employeeId: "priya", squareJobId: "BARISTA", startAt: at(18, "09:30"), endAt: at(18, "15:30"), ...stamp("Alex") }).returning();
    await publishSchedule({ scheduleId, audience: "NONE", manager: { id: 1, name: "Dana Whitlock" }, client: square as never });
    await db.update(schema.shifts).set({ employeeId: null, status: "edited_after_publish", ...stamp("Marcus Bell") }).where(eq(schema.shifts.id, s.id));
    expect(await lines()).toEqual([
      "Alex: created: Wed 11/18 9:30a–3:30p Priya Nolan",
      "Dana Whitlock (publish): sent to Square for the first time",
      "Dana Whitlock (publish): status: draft (staff do not see it) → published",
      "Marcus Bell: person: Priya Nolan → open shift · status: published → changed since publish",
    ]);
  });

  it("history through the pull: a shift made in Square, changed in Square, then deleted in Square", async () => {
    square.seed("SQ-B", shown(), { published: true, version: 2 });
    const pull = () => importFromSquare({ locationId: "HS", weekStart: "2026-11-16", client: square as never });
    await pull();
    const sq = square.shifts.get("SQ-B")!;
    sq.draft = { ...sq.draft, team_member_id: "owen" };
    sq.published = { ...sq.draft };
    sq.version = 4;
    await pull();
    square.shifts.delete("SQ-B");
    await pull();
    expect(await lines()).toEqual([
      "Pull from Square (automatic): created: Wed 11/18 9:30a–3:30p Priya Nolan (from Square)",
      "Pull from Square (automatic): person: Priya Nolan → Owen Marsh",
      "Pull from Square (automatic): deleted for good: Wed 11/18 9:30a–3:30p Owen Marsh",
    ]);
  });

  it("the pull keeps a shift edited in the app when Square deletes it, and the next publish puts it back", async () => {
    square.seed("SQ-C", shown(), { published: false, version: 1 });
    const pull = () => importFromSquare({ locationId: "HS", weekStart: "2026-11-16", client: square as never });
    await pull();
    const [mine] = await db.select().from(schema.shifts).where(eq(schema.shifts.squareShiftId, "SQ-C"));
    // a manager edits it here (updated well after the pull's clock)
    await db.update(schema.shifts).set({ employeeId: "owen", updatedAt: new Date(mine.createdAt.getTime() + 60_000), ...stamp("Dana Whitlock") }).where(eq(schema.shifts.id, mine.id));
    square.shifts.delete("SQ-C");
    const r = await pull();
    expect(r).toMatchObject({ removed: [], unlinked: [{ localId: mine.id, squareShiftId: "SQ-C" }] });
    const [after] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, mine.id));
    expect(after).toMatchObject({ squareShiftId: null, status: "draft", employeeId: "owen" });

    const pub = await publishSchedule({ scheduleId, audience: "NONE", manager: { id: 1, name: "Dana Whitlock" }, client: square as never });
    expect(pub).toMatchObject({ created: 1, errors: [] });
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers/testdb";
import * as schema from "@/db/schema";
import { swapOrMoveSlot } from "@/lib/services/slots";

let db: Awaited<ReturnType<typeof freshDb>>;
let scheduleId: number;
let baristaSlot: number, toastSlot: number, midSlot: number;
let baristaShift: string, toastShift: string;

const T = (hhmm: string) => new Date(`2026-11-23T${hhmm}:00-07:00`);

beforeEach(async () => {
  db = await freshDb();
  await db.insert(schema.locations).values({ id: "HS", name: "Harbor Street", timezone: "America/Denver" });
  await db.insert(schema.jobs).values([
    { id: "JOB_BAR", title: "Barista" },
    { id: "JOB_TOAST", title: "Toast" },
  ]);
  await db.insert(schema.employees).values([
    { id: "tessa", displayName: "Tessa" },
    { id: "bea", displayName: "Bea" },
  ]);
  // both hold both jobs
  await db.insert(schema.employeeJobs).values([
    { employeeId: "tessa", squareJobId: "JOB_BAR", jobTitle: "Barista", hourlyRateCents: 1500 },
    { employeeId: "tessa", squareJobId: "JOB_TOAST", jobTitle: "Toast", hourlyRateCents: 1500 },
    { employeeId: "bea", squareJobId: "JOB_BAR", jobTitle: "Barista", hourlyRateCents: 1500 },
    { employeeId: "bea", squareJobId: "JOB_TOAST", jobTitle: "Toast", hourlyRateCents: 1500 },
  ]);
  const [area] = await db.insert(schema.workAreas).values({ locationId: "HS", name: "Café", defaultSquareJobId: "JOB_BAR" }).returning();
  const [pBar] = await db.insert(schema.positions).values({ name: "Barista" }).returning();
  const [pToast] = await db.insert(schema.positions).values({ name: "Toast" }).returning();
  const [pMid] = await db.insert(schema.positions).values({ name: "Mid" }).returning();
  // Barista and Toast share the same hours (the case that broke publish); Mid differs.
  const [sBar] = await db.insert(schema.slots).values({ workAreaId: area.id, dayType: "weekday", positionId: pBar.id, label: "Opening Barista", startTime: "06:30", endTime: "13:00", squareJobId: "JOB_BAR" }).returning();
  const [sToast] = await db.insert(schema.slots).values({ workAreaId: area.id, dayType: "weekday", positionId: pToast.id, label: "Opening Toast", startTime: "06:30", endTime: "13:00", squareJobId: "JOB_TOAST" }).returning();
  const [sMid] = await db.insert(schema.slots).values({ workAreaId: area.id, dayType: "weekday", positionId: pMid.id, label: "Mid", startTime: "09:00", endTime: "15:30", squareJobId: "JOB_BAR" }).returning();
  baristaSlot = sBar.id; toastSlot = sToast.id; midSlot = sMid.id;
  const [sch] = await db.insert(schema.schedules).values({ locationId: "HS", workAreaId: area.id, weekStart: "2026-11-23" }).returning();
  scheduleId = sch.id;
  // two PUBLISHED shifts at the same hours
  const [a] = await db.insert(schema.shifts).values({ scheduleId, employeeId: "tessa", squareJobId: "JOB_BAR", startAt: T("06:30"), endAt: T("13:00"), slotId: baristaSlot, note: "Opening Barista", status: "published", squareShiftId: "SQ_BAR", squareVersion: 1 }).returning();
  const [b] = await db.insert(schema.shifts).values({ scheduleId, employeeId: "bea", squareJobId: "JOB_TOAST", startAt: T("06:30"), endAt: T("13:00"), slotId: toastSlot, note: "Opening Toast", status: "published", squareShiftId: "SQ_TOAST", squareVersion: 1 }).returning();
  baristaShift = a.id; toastShift = b.id;
});

const get = async (id: string) => (await db.select().from(schema.shifts).where(eq(schema.shifts.id, id)))[0];

describe("swapOrMoveSlot — swap", () => {
  it("trades roles without ever reassigning a Square shift (the publish-400 case)", async () => {
    const out = await swapOrMoveSlot({ scheduleId, sourceShiftId: toastShift, targetShiftId: baristaShift, actor: "test" });
    expect(out.swapped).toBe(true);

    const bar = await get(baristaShift);
    const toast = await get(toastShift); // was Bea/Toast

    // each shift keeps ITS person and ITS Square shift id — nothing changes hands
    expect(bar.employeeId).toBe("tessa");
    expect(bar.squareShiftId).toBe("SQ_BAR");
    expect(toast.employeeId).toBe("bea");
    expect(toast.squareShiftId).toBe("SQ_TOAST");

    expect(bar.slotId).toBe(toastSlot);
    expect(bar.squareJobId).toBe("JOB_TOAST");
    expect(bar.note).toBe("Opening Toast");
    expect(toast.slotId).toBe(baristaSlot);
    expect(toast.squareJobId).toBe("JOB_BAR");

    // both need republishing
    expect(bar.status).toBe("edited_after_publish");
    expect(toast.status).toBe("edited_after_publish");
  });

  it("the overlapping pair swaps without tripping the double-booking guard", async () => {
    // both shifts are 06:30–13:00; the swap must not 409 on their mutual overlap
    await expect(swapOrMoveSlot({ scheduleId, sourceShiftId: baristaShift, targetShiftId: toastShift })).resolves.toMatchObject({ swapped: true });
  });

  it("refuses when a person would then overlap a THIRD shift they hold", async () => {
    await db.insert(schema.shifts).values({ scheduleId, employeeId: "tessa", squareJobId: "JOB_BAR", startAt: T("06:30"), endAt: T("10:00"), status: "draft" });
    await expect(swapOrMoveSlot({ scheduleId, sourceShiftId: baristaShift, targetShiftId: toastShift })).rejects.toBeDefined();
  });
});

describe("swapOrMoveSlot — move", () => {
  it("moves a person into an empty slot, retimes to it, and empties the old slot", async () => {
    const out = await swapOrMoveSlot({ scheduleId, sourceShiftId: baristaShift, targetSlotId: midSlot, targetDate: "2026-11-23" });
    expect(out.moved).toBe(true);
    const moved = await get(baristaShift);
    expect(moved.employeeId).toBe("tessa"); // person unchanged
    expect(moved.slotId).toBe(midSlot); // now fills Mid
    expect(moved.startAt.toISOString()).toBe(T("09:00").toISOString()); // retimed to Mid's hours
    expect(moved.endAt.toISOString()).toBe(T("15:30").toISOString());
    // nothing else now fills the Barista slot
    const all = await db.select().from(schema.shifts).where(eq(schema.shifts.scheduleId, scheduleId));
    expect(all.some((s) => s.slotId === baristaSlot && !s.deleted)).toBe(false);
  });
});

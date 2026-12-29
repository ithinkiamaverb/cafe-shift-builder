import { describe, it, expect } from "vitest";
import { dayWindow, fromMin, headcount, pct, toMin, type DayRow } from "@/app/builder/timeline";
import type { Shift } from "@/app/builder/types";

const TZ = "America/Denver";

function shift(start: string, end: string): Shift {
  return {
    id: `${start}-${end}`,
    scheduleId: 1,
    employeeId: "e",
    squareJobId: "j",
    startAt: new Date(`2026-11-03T${start}:00-07:00`).toISOString(),
    endAt: new Date(`2026-11-03T${end}:00-07:00`).toISOString(),
    breakMin: 0,
    note: null,
    status: "draft",
    squareShiftId: null,
    slotId: null,
    warnings: [],
  };
}

describe("day timeline", () => {
  it("reads a 00:00 end as midnight", () => {
    expect(toMin("00:00", true)).toBe(24 * 60);
    expect(toMin("06:30")).toBe(390);
    expect(fromMin(390)).toBe("06:30");
  });

  it("widens the 7a–7p window to whole hours around the shifts", () => {
    expect(dayWindow([])).toEqual({ startMin: 420, endMin: 1140 });
    expect(dayWindow([{ start: "06:30", end: "19:30" }])).toEqual({ startMin: 360, endMin: 1200 });
  });

  it("places times as a percentage of the window", () => {
    const w = { startMin: 360, endMin: 1140 }; // 6a–7p
    expect(pct(360, w)).toBe(0);
    expect(pct(1140, w)).toBe(100);
    expect(pct(390, w)).toBeCloseTo((30 / 780) * 100);
  });

  it("counts people on shift per half hour", () => {
    const rows: DayRow[] = [
      { employeeId: "a", name: "A", shifts: [shift("06:30", "13:00")] },
      { employeeId: "b", name: "B", shifts: [shift("12:30", "19:00")] },
      { employeeId: null, name: "Open shift", shifts: [shift("09:00", "15:00")] }, // open shifts aren't people
    ];
    const c = new Map(headcount(rows, { startMin: 360, endMin: 1140 }, TZ).map((x) => [fromMin(x.min), x.count]));
    expect(c.get("06:00")).toBe(0);
    expect(c.get("06:30")).toBe(1);
    expect(c.get("12:30")).toBe(2);
    expect(c.get("13:00")).toBe(1);
  });
});

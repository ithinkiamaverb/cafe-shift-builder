import { describe, it, expect } from "vitest";
import {
  evaluateShift,
  summarizeWarnings,
  type GuardrailContext,
  type GuardrailShift,
} from "@/lib/guardrails/engine";

const TZ = "America/Denver";

// Helper: a shift on a local date/time in Denver (MDT in June, UTC-6)
function shift(
  id: string,
  date: string,
  start: string,
  end: string,
  breakMin = 0,
  employeeId: string | null = "emp1",
): GuardrailShift {
  return {
    id,
    employeeId,
    startAt: new Date(`${date}T${start}:00-06:00`),
    endAt: new Date(`${date}T${end}:00-06:00`),
    breakMin,
  };
}

function ctx(overrides: Partial<GuardrailContext> = {}): GuardrailContext {
  return {
    timezone: TZ,
    otherShifts: [],
    timeOff: [],
    availability: [],
    maxHoursPerWeek: null,
    taggedToArea: true,
    employeeName: "Ava Barista",
    ...overrides,
  };
}

describe("evaluateShift", () => {
  it("returns no warnings for a clean shift", () => {
    expect(evaluateShift(shift("s1", "2026-06-15", "08:00", "14:00"), ctx())).toEqual([]);
  });

  it("skips person-level checks for open shifts", () => {
    const s = shift("s1", "2026-06-15", "08:00", "14:00", 0, null);
    const warnings = evaluateShift(s, ctx({ taggedToArea: false }));
    expect(warnings).toEqual([]);
  });

  it("flags approved time-off conflicts as red", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-15", "08:00", "14:00"),
      ctx({
        timeOff: [
          { startDate: "2026-06-14", endDate: "2026-06-16", startTime: null, endTime: null, status: "approved" },
        ],
      }),
    );
    expect(warnings).toMatchObject([{ type: "time_off", severity: "red" }]);
  });

  it("warns (not red) on a pending time-off request", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-15", "08:00", "14:00"),
      ctx({
        timeOff: [
          { startDate: "2026-06-15", endDate: "2026-06-15", startTime: null, endTime: null, status: "pending" },
        ],
      }),
    );
    expect(warnings).toMatchObject([{ type: "time_off", severity: "warn" }]);
    expect(warnings[0].message).toContain("pending");
  });

  it("ignores declined time off", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-15", "08:00", "14:00"),
      ctx({
        timeOff: [
          { startDate: "2026-06-15", endDate: "2026-06-15", startTime: null, endTime: null, status: "declined" },
        ],
      }),
    );
    expect(warnings).toEqual([]);
  });

  it("approved time off outranks a pending request on the same day", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-15", "08:00", "14:00"),
      ctx({
        timeOff: [
          { startDate: "2026-06-15", endDate: "2026-06-15", startTime: null, endTime: null, status: "pending" },
          { startDate: "2026-06-14", endDate: "2026-06-16", startTime: null, endTime: null, status: "approved" },
        ],
      }),
    );
    expect(warnings).toMatchObject([{ type: "time_off", severity: "red" }]);
  });

  it("warns when a shift is outside the person's Square availability windows", () => {
    const avail = (dayOfWeek: number, startTime: string | null, endTime: string | null) => ({
      dayOfWeek, startDate: null, endDate: null, startTime, endTime, type: "available" as const,
    });
    const c = ctx({ availability: [avail(1, "06:00", "14:00")] });
    expect(evaluateShift(shift("s1", "2026-06-15", "08:00", "14:00"), c)).toEqual([]);
    expect(evaluateShift(shift("s2", "2026-06-15", "12:00", "16:00"), c)).toMatchObject([
      { type: "unavailable", severity: "warn" },
    ]);
    expect(evaluateShift(shift("s3", "2026-06-16", "08:00", "12:00"), c)[0].message).toContain("not available on Tues");
  });

  it("gives no availability warning to someone who has set none", () => {
    expect(evaluateShift(shift("s1", "2026-06-15", "08:00", "14:00"), ctx({ availability: [] }))).toEqual([]);
  });

  it("respects partial-day time-off windows", () => {
    const base = ctx({
      timeOff: [
        { startDate: "2026-06-15", endDate: "2026-06-15", startTime: "16:00", endTime: "20:00", status: "approved" },
      ],
    });
    expect(evaluateShift(shift("s1", "2026-06-15", "08:00", "14:00"), base)).toEqual([]);
    expect(evaluateShift(shift("s2", "2026-06-15", "14:00", "18:00"), base)).toMatchObject([
      { type: "time_off" },
    ]);
  });

  it("flags recurring unavailable windows", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-15", "08:00", "14:00"),
      ctx({
        availability: [
          { dayOfWeek: 1, startDate: null, endDate: null, startTime: "06:00", endTime: "12:00", type: "unavailable" },
        ],
      }),
    );
    expect(warnings).toMatchObject([{ type: "unavailable", severity: "warn" }]);
  });

  it("does not flag availability on non-matching days", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-16", "08:00", "14:00"), // Tuesday
      ctx({
        availability: [
          { dayOfWeek: 1, startDate: null, endDate: null, startTime: null, endTime: null, type: "unavailable" },
        ],
      }),
    );
    expect(warnings).toEqual([]);
  });

  it("flags double-booking across overlapping shifts", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-15", "08:00", "14:00"),
      ctx({ otherShifts: [shift("s2", "2026-06-15", "12:00", "18:00")] }),
    );
    expect(warnings).toMatchObject([{ type: "double_booking", severity: "red" }]);
  });

  it("does not flag back-to-back shifts as double-booked", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-15", "08:00", "14:00"),
      ctx({ otherShifts: [shift("s2", "2026-06-15", "14:00", "18:00")] }),
    );
    expect(warnings).toEqual([]);
  });

  it("warns approaching overtime at 38h and goes red at 40h", () => {
    // four 9.5h other shifts = 38h, plus this 4h shift = 42h → red
    const others = ["08", "09", "10", "11"].map((d, i) =>
      shift(`o${i}`, `2026-06-${d}`, "08:00", "17:30"),
    );
    const red = evaluateShift(shift("s1", "2026-06-12", "08:00", "12:00"), ctx({ otherShifts: others }));
    expect(red).toMatchObject([{ type: "overtime", severity: "red" }]);

    // 3 others (28.5h) + 10h this = 38.5 → warn
    const warn = evaluateShift(
      shift("s1", "2026-06-12", "08:00", "18:00"),
      ctx({ otherShifts: others.slice(0, 3) }),
    );
    expect(warn).toMatchObject([{ type: "overtime", severity: "warn" }]);
  });

  it("does not call exactly 40.0 hours overtime", () => {
    const others = ["08", "09", "10", "11"].map((d, i) => shift(`o${i}`, `2026-06-${d}`, "06:30", "14:30"));
    const w = evaluateShift(shift("s1", "2026-06-12", "06:30", "14:30"), ctx({ otherShifts: others }));
    expect(w).toMatchObject([{ type: "overtime", severity: "warn" }]);
  });

  it("deducts unpaid breaks from weekly hours", () => {
    // 40h gross − 5×60min breaks = 35h paid → no overtime warning
    const others = ["08", "09", "10", "11"].map((d, i) =>
      shift(`o${i}`, `2026-06-${d}`, "08:00", "16:00", 60),
    );
    const warnings = evaluateShift(
      shift("s1", "2026-06-12", "08:00", "16:00", 60),
      ctx({ otherShifts: others }),
    );
    expect(warnings).toEqual([]);
  });

  it("enforces per-employee max hours", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-15", "08:00", "14:00"),
      ctx({
        maxHoursPerWeek: 20,
        otherShifts: [shift("s2", "2026-06-16", "08:00", "23:00")],
      }),
    );
    expect(warnings).toMatchObject([{ type: "max_hours", severity: "warn" }]);
  });

  it("soft-warns when employee is not tagged to the area", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-15", "08:00", "14:00"),
      ctx({ taggedToArea: false }),
    );
    expect(warnings).toMatchObject([{ type: "untagged", severity: "warn" }]);
  });

  it("handles overnight shifts split across local days", () => {
    const overnight: GuardrailShift = {
      id: "s1",
      employeeId: "emp1",
      startAt: new Date("2026-06-15T22:00:00-06:00"),
      endAt: new Date("2026-06-16T04:00:00-06:00"),
      breakMin: 0,
    };
    const warnings = evaluateShift(
      overnight,
      ctx({
        timeOff: [
          { startDate: "2026-06-16", endDate: "2026-06-16", startTime: null, endTime: null, status: "approved" },
        ],
      }),
    );
    expect(warnings).toMatchObject([{ type: "time_off" }]);
  });
});

describe("consecutive days", () => {
  // helper: one shift per date for the same employee
  const dayShifts = (dates: string[], idPrefix = "o") =>
    dates.map((d, i) => shift(`${idPrefix}${i}`, d, "08:00", "12:00"));

  it("no warning at 5 days in a row", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-12", "08:00", "12:00"), // Fri
      ctx({ otherShifts: dayShifts(["2026-06-08", "2026-06-09", "2026-06-10", "2026-06-11"]) }),
    );
    expect(warnings).toEqual([]);
  });

  it("warns at 6 days in a row", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-13", "08:00", "12:00"), // Sat
      ctx({
        otherShifts: dayShifts([
          "2026-06-08",
          "2026-06-09",
          "2026-06-10",
          "2026-06-11",
          "2026-06-12",
        ]),
      }),
    );
    expect(warnings).toMatchObject([{ type: "consecutive_days", severity: "warn" }]);
    expect(warnings[0].message).toContain("6 days in a row");
  });

  it("goes red at 7+ days in a row", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-14", "08:00", "12:00"), // Sun
      ctx({
        otherShifts: dayShifts([
          "2026-06-08",
          "2026-06-09",
          "2026-06-10",
          "2026-06-11",
          "2026-06-12",
          "2026-06-13",
        ]),
      }),
    );
    expect(warnings.some((w) => w.type === "consecutive_days" && w.severity === "red")).toBe(true);
  });

  it("counts runs across week boundaries via surroundingShifts", () => {
    // shift on Mon 06-08; prior week Wed–Sun all worked (in surroundingShifts,
    // NOT otherShifts — different week) → 6-day run, but weekly hours stay low
    const warnings = evaluateShift(
      shift("s1", "2026-06-08", "08:00", "12:00"),
      ctx({
        otherShifts: [],
        surroundingShifts: dayShifts(
          ["2026-06-03", "2026-06-04", "2026-06-05", "2026-06-06", "2026-06-07"],
          "p",
        ),
      }),
    );
    expect(warnings).toMatchObject([{ type: "consecutive_days", severity: "warn" }]);
  });

  it("a day off resets the run", () => {
    const warnings = evaluateShift(
      shift("s1", "2026-06-13", "08:00", "12:00"),
      ctx({
        // gap on 06-10
        otherShifts: dayShifts(["2026-06-08", "2026-06-09", "2026-06-11", "2026-06-12"]),
      }),
    );
    expect(warnings).toEqual([]);
  });
});

describe("summarizeWarnings", () => {
  it("counts totals, reds, and types", () => {
    const summary = summarizeWarnings([
      { id: "a", warnings: [{ type: "overtime", severity: "red", message: "" }] },
      {
        id: "b",
        warnings: [
          { type: "untagged", severity: "warn", message: "" },
          { type: "time_off", severity: "red", message: "" },
        ],
      },
      { id: "c", warnings: [] },
    ]);
    expect(summary).toEqual({
      total: 3,
      red: 2,
      byType: { overtime: 1, untagged: 1, time_off: 1 },
    });
  });
});

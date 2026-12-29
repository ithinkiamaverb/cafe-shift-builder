import { describe, it, expect } from "vitest";
import {
  cellFor,
  computeCoverage,
  describeDay,
  levelFor,
  DEFAULT_MIN_COVERAGE,
  type CoverageEmployee,
} from "@/lib/coverage";
import type { AvailabilityEntry } from "@/lib/guardrails/engine";

const MON = "2026-06-15";
const TUE = "2026-06-16";

const win = (dayOfWeek: number, startTime: string | null = null, endTime: string | null = null): AvailabilityEntry => ({
  dayOfWeek,
  startDate: null,
  endDate: null,
  startTime,
  endTime,
  type: "available",
});
/** Available all day, every day — the "no restrictions" baseline under Square's model. */
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((d) => win(d));

function emp(id: string, overrides: Partial<CoverageEmployee> = {}): CoverageEmployee {
  return { id, name: id, areaIds: [1], timeOff: [], availability: ALL_WEEK, ...overrides };
}

describe("cellFor", () => {
  it("is available with all-day windows every day", () => {
    expect(cellFor(emp("a"), MON)).toEqual({ state: "available", notes: [], availabilitySet: true });
  });

  it("is not_set when the person has set no availability in Square", () => {
    const cell = cellFor(emp("a", { availability: [] }), MON);
    expect(cell.state).toBe("not_set");
    expect(cell.availabilitySet).toBe(false);
  });

  it("has windows but none on this weekday → unavailable", () => {
    const e = emp("a", { availability: [win(2)] }); // Tuesdays only
    expect(cellFor(e, MON).state).toBe("unavailable");
    expect(cellFor(e, MON).notes[0]).toContain("Not available on Mon");
    expect(cellFor(e, TUE).state).toBe("available");
  });

  it("only part-day windows → partial, listing every window (two in one day)", () => {
    const e = emp("a", { availability: [win(1, "05:30", "06:30"), win(1, "08:30", "15:00")] });
    const cell = cellFor(e, MON);
    expect(cell.state).toBe("partial");
    expect(cell.notes[0]).toBe("Available 05:30–06:30, 08:30–15:00");
  });

  it("approved all-day time off → timeoff", () => {
    const e = emp("a", {
      timeOff: [{ startDate: MON, endDate: TUE, startTime: null, endTime: null, status: "approved" }],
    });
    expect(cellFor(e, MON).state).toBe("timeoff");
    expect(cellFor(e, TUE).state).toBe("timeoff");
    expect(cellFor(e, "2026-06-17").state).toBe("available");
  });

  it("pending all-day request → requested; declined → ignored", () => {
    const pending = emp("a", {
      timeOff: [{ startDate: MON, endDate: MON, startTime: null, endTime: null, status: "pending" }],
    });
    expect(cellFor(pending, MON).state).toBe("requested");
    const declined = emp("b", {
      timeOff: [{ startDate: MON, endDate: MON, startTime: null, endTime: null, status: "declined" }],
    });
    expect(cellFor(declined, MON).state).toBe("available");
  });

  it("a manual weekly unavailable rule still overrides", () => {
    const e = emp("a", {
      availability: [...ALL_WEEK, { dayOfWeek: 1, startDate: null, endDate: null, startTime: null, endTime: null, type: "unavailable" }],
    });
    expect(cellFor(e, MON).state).toBe("unavailable");
    expect(cellFor(e, TUE).state).toBe("available");
  });

  it("all-day out beats a pending request on the same day", () => {
    const e = emp("a", {
      timeOff: [
        { startDate: MON, endDate: MON, startTime: null, endTime: null, status: "pending" },
        { startDate: MON, endDate: MON, startTime: null, endTime: null, status: "approved" },
      ],
    });
    expect(cellFor(e, MON).state).toBe("timeoff");
  });
});

describe("levelFor", () => {
  it("short when below minimum", () => expect(levelFor(1, 0, 2)).toBe("short"));
  it("at_risk when pending requests would push it below", () => expect(levelFor(2, 1, 2)).toBe("at_risk"));
  it("at_risk when it relies on people with no availability set", () => expect(levelFor(3, 0, 2, 2)).toBe("at_risk"));
  it("tight when exactly at minimum", () => expect(levelFor(2, 0, 2)).toBe("tight"));
  it("ok with slack", () => expect(levelFor(3, 1, 2)).toBe("ok"));
});

describe("computeCoverage", () => {
  const areas = [
    { id: 1, name: "Bar", minCoverage: 2 },
    { id: 2, name: "Kitchen", minCoverage: null },
  ];

  it("counts per area, subtracting only people who are out", () => {
    const result = computeCoverage({
      dates: [MON],
      areas,
      employees: [
        emp("a"),
        emp("b", { timeOff: [{ startDate: MON, endDate: MON, startTime: null, endTime: null, status: "approved" }] }),
        emp("c", { timeOff: [{ startDate: MON, endDate: MON, startTime: null, endTime: null, status: "pending" }] }),
        emp("d", { areaIds: [1, 2] }),
      ],
    });
    expect(result.areas[0].days[0]).toMatchObject({ available: 3, pendingOut: 1, unknown: 0, min: 2, level: "ok" });
    expect(result.areas[1].days[0]).toMatchObject({ available: 1, min: DEFAULT_MIN_COVERAGE, level: "short" });
    expect(result.areas[1].employeeIds).toEqual(["d"]);
  });

  it("flags at_risk when approving pending requests would leave too few", () => {
    const result = computeCoverage({
      dates: [MON],
      areas: [areas[0]],
      employees: [
        emp("a"),
        emp("b", { timeOff: [{ startDate: MON, endDate: MON, startTime: null, endTime: null, status: "pending" }] }),
      ],
    });
    const day = result.areas[0].days[0];
    expect(day.level).toBe("at_risk");
    expect(describeDay("Bar", day)).toContain("drops to 1 of 2");
  });

  it("flags at_risk when coverage depends on people with no availability set", () => {
    const result = computeCoverage({
      dates: [MON],
      areas: [areas[0]],
      employees: [emp("a"), emp("b", { availability: [] }), emp("c", { availability: [] })],
    });
    const day = result.areas[0].days[0];
    expect(day).toMatchObject({ available: 3, unknown: 2, level: "at_risk" });
    expect(describeDay("Bar", day)).toContain("only 1 of 2 confirmed — 2 with no availability set");
  });

  it("describeDay is silent for healthy days", () => {
    expect(
      describeDay("Bar", { date: MON, available: 3, partial: 0, pendingOut: 0, unknown: 0, min: 2, level: "ok" }),
    ).toBeNull();
  });
});

describe("computeCoverage — need from role slots", () => {
  it("uses the per-date slot count instead of the flat minimum", () => {
    const result = computeCoverage({
      dates: [MON, TUE],
      areas: [{ id: 1, name: "Cafe", minCoverage: 2, neededByDate: { [MON]: 7 } }],
      employees: [emp("a"), emp("b"), emp("c")],
    });
    const [mon, tue] = result.areas[0].days;
    expect(mon.min).toBe(7);
    expect(mon.level).toBe("short");
    expect(tue.min).toBe(2); // no slot count for the date → flat minimum
    expect(result.areas[0].fromSlots).toBe(true);
  });
});

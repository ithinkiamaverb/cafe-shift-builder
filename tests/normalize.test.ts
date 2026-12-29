import { describe, it, expect } from "vitest";
import {
  timeOffHash,
  availabilityHash,
  matchEmployee,
  planTimeOffSync,
  isShortRead,
  isFormerStaff,
  type ExistingScrapedTimeOff,
  type ScrapedTimeOff,
} from "@/lib/scrape/normalize";

describe("hashes", () => {
  const base: ScrapedTimeOff = {
    employeeName: "Ava Barista",
    startDate: "2026-06-15",
    endDate: "2026-06-16",
    startTime: null,
    endTime: null,
    status: "approved",
  };

  it("is stable across re-scrapes (idempotent upserts)", () => {
    expect(timeOffHash("emp1", base)).toBe(timeOffHash("emp1", { ...base }));
  });

  it("changes when identity fields change", () => {
    expect(timeOffHash("emp1", base)).not.toBe(timeOffHash("emp2", base));
    expect(timeOffHash("emp1", base)).not.toBe(
      timeOffHash("emp1", { ...base, endDate: "2026-06-17" }),
    );
    expect(timeOffHash("emp1", base)).not.toBe(
      timeOffHash("emp1", { ...base, status: "pending" }),
    );
  });

  it("availability and timeoff hashes never collide", () => {
    expect(
      availabilityHash("emp1", {
        employeeName: "Ava",
        dayOfWeek: 1,
        startTime: null,
        endTime: null,
        type: "unavailable",
      }),
    ).not.toBe(timeOffHash("emp1", base));
  });
});

describe("matchEmployee", () => {
  const employees = [
    { id: "e1", displayName: "Ava Barista" },
    { id: "e2", displayName: "Ben Barista" },
    { id: "e3", displayName: "Ben Barista" }, // duplicate name
  ];

  it("prefers a scraped square id", () => {
    expect(
      matchEmployee({ employeeName: "Whoever", squareTeamMemberId: "e9" }, employees, {}),
    ).toBe("e9");
  });

  it("uses the manual mapping table next", () => {
    expect(
      matchEmployee({ employeeName: "A. Barista" }, employees, { "a. barista": "e1" }),
    ).toBe("e1");
  });

  it("matches unique names case-insensitively", () => {
    expect(matchEmployee({ employeeName: "ava barista" }, employees, {})).toBe("e1");
  });

  it("returns null for ambiguous names (needs manual mapping)", () => {
    expect(matchEmployee({ employeeName: "Ben Barista" }, employees, {})).toBeNull();
  });

  it("returns null for unknown names", () => {
    expect(matchEmployee({ employeeName: "Nobody" }, employees, {})).toBeNull();
  });
});

describe("matchEmployee with Square's inactive duplicates", () => {
  const roster = [
    { id: "old1", displayName: "Mina Example", status: "INACTIVE" },
    { id: "old2", displayName: "Mina Example", status: "INACTIVE" },
    { id: "live", displayName: "Mina Example", status: "ACTIVE" },
    { id: "a1", displayName: "Sam Twin", status: "ACTIVE" },
    { id: "a2", displayName: "Sam Twin", status: "ACTIVE" },
  ];
  it("picks the single active record when a name has inactive copies", () => {
    expect(matchEmployee({ employeeName: "Mina Example" }, roster, {})).toBe("live");
  });
  it("still refuses two active people with the same name", () => {
    expect(matchEmployee({ employeeName: "Sam Twin" }, roster, {})).toBeNull();
  });
});

describe("isFormerStaff", () => {
  const roster = [
    { displayName: "Cleo Example", status: "INACTIVE" },
    { displayName: "Cleo Example", status: "INACTIVE" },
    { displayName: "Pia Example", status: "INACTIVE" },
    { displayName: "Pia Example", status: "ACTIVE" },
  ];
  it("is true when every record with the name is inactive", () => expect(isFormerStaff("Cleo Example", roster)).toBe(true));
  it("is false when any record is active", () => expect(isFormerStaff("Pia Example", roster)).toBe(false));
  it("is false for a name nobody has (a real unmatched name)", () => expect(isFormerStaff("New Person", roster)).toBe(false));
});

describe("isShortRead", () => {
  it("more than 20% fewer than the last good run (296) is short", () => {
    expect(isShortRead(236, 296)).toBe(true); // 20.3% fewer
    expect(isShortRead(237, 296)).toBe(false); // 19.9% fewer
    expect(isShortRead(0, 296)).toBe(true);
    expect(isShortRead(310, 296)).toBe(false);
  });
  it("is never short with no good run to compare against", () => {
    expect(isShortRead(5, null)).toBe(false);
    expect(isShortRead(0, 0)).toBe(false);
  });
  it("a lower count a person accepted is trusted, within the same 20%", () => {
    expect(isShortRead(180, 296, 180)).toBe(false);
    expect(isShortRead(150, 296, 180)).toBe(false); // 16.7% under the accepted count
    expect(isShortRead(120, 296, 180)).toBe(true);
  });
});

describe("planTimeOffSync", () => {
  const TODAY = "2026-10-13";
  const req = (over: Partial<ScrapedTimeOff & { employeeId: string }> = {}) => ({
    employeeName: "Ava Barista",
    employeeId: "emp1",
    startDate: "2026-10-17",
    endDate: "2026-10-17",
    startTime: null,
    endTime: null,
    status: "pending" as const,
    ...over,
  });
  const row = (over: Partial<ExistingScrapedTimeOff> = {}): ExistingScrapedTimeOff => ({
    id: 1,
    employeeId: "emp1",
    startDate: "2026-10-17",
    endDate: "2026-10-17",
    startTime: null,
    endTime: null,
    status: "pending",
    ...over,
  });

  it("inserts a new request", () => {
    const plan = planTimeOffSync([], [req()], new Set(), TODAY);
    expect(plan.insert).toHaveLength(1);
    expect(plan.insert[0].hash).toBe(timeOffHash("emp1", req()));
    expect(plan.updateStatus).toEqual([]);
    expect(plan.remove).toEqual([]);
  });

  it("does nothing when the request is unchanged", () => {
    const plan = planTimeOffSync([row()], [req()], new Set([timeOffHash("emp1", req())]), TODAY);
    expect(plan).toEqual({ insert: [], updateStatus: [], remove: [], missed: [], seenAgain: [] });
  });

  it("updates in place when Square approves a pending request — no second row", () => {
    const approved = req({ status: "approved" });
    const plan = planTimeOffSync([row()], [approved], new Set([timeOffHash("emp1", req())]), TODAY);
    expect(plan.insert).toEqual([]);
    expect(plan.updateStatus).toEqual([{ id: 1, status: "approved", hash: timeOffHash("emp1", approved) }]);
    expect(plan.remove).toEqual([]);
  });

  it("removes the scraped row instead when a manual row already records the new status", () => {
    const approved = req({ status: "approved" });
    const taken = new Set([timeOffHash("emp1", req()), timeOffHash("emp1", approved)]);
    const plan = planTimeOffSync([row()], [approved], taken, TODAY);
    expect(plan.updateStatus).toEqual([]);
    expect(plan.remove).toEqual([1]);
  });

  it("an upcoming request Square does not list is kept after ONE miss and counted (a bad read must not delete it)", () => {
    const other = req({ employeeId: "emp2", startDate: "2026-10-20", endDate: "2026-10-20" });
    const plan = planTimeOffSync([row()], [other], new Set(), TODAY);
    expect(plan.remove).toEqual([]);
    expect(plan.missed).toEqual([1]);
    expect(plan.insert).toHaveLength(1);
  });

  it("is removed when the second scrape in a row does not list it (withdrawn in Square)", () => {
    const other = req({ employeeId: "emp2", startDate: "2026-10-20", endDate: "2026-10-20" });
    const plan = planTimeOffSync([row({ missedRuns: 1 })], [other], new Set(), TODAY);
    expect(plan.remove).toEqual([1]);
    expect(plan.missed).toEqual([]);
  });

  it("a request missed once and then listed again goes back to 0", () => {
    const plan = planTimeOffSync([row({ missedRuns: 1 })], [req()], new Set([timeOffHash("emp1", req())]), TODAY);
    expect(plan).toEqual({ insert: [], updateStatus: [], remove: [], missed: [], seenAgain: [1] });
  });

  it("a short read removes nothing and counts no miss, even for a row already missed once", () => {
    const other = req({ employeeId: "emp2", startDate: "2026-10-20", endDate: "2026-10-20" });
    const plan = planTimeOffSync([row({ missedRuns: 1 }), row({ id: 2, employeeId: "emp3" })], [other], new Set(), TODAY, { shortRead: true });
    expect(plan.remove).toEqual([]);
    expect(plan.missed).toEqual([]);
    expect(plan.insert).toHaveLength(1); // what it did read is still added
  });

  it("keeps past requests that have aged off Square's page", () => {
    const past = row({ startDate: "2026-09-01", endDate: "2026-09-02" });
    const plan = planTimeOffSync([past], [req({ employeeId: "emp2" })], new Set(), TODAY);
    expect(plan.remove).toEqual([]);
  });

  it("removes nothing when the scrape found no requests at all (could be a broken page)", () => {
    const plan = planTimeOffSync([row()], [], new Set(), TODAY);
    expect(plan.remove).toEqual([]);
  });

  it("treats a duplicated row on the page as one request", () => {
    const plan = planTimeOffSync([], [req(), req()], new Set(), TODAY);
    expect(plan.insert).toHaveLength(1);
  });
});

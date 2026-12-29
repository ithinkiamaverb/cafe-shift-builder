import { describe, it, expect } from "vitest";
import { alsoOff, alsoOffText, defaultLocation, groupByWeek, weekLabel, type RequestRow } from "@/lib/requests-view";

const r = (id: number, employeeId: string, startDate: string, endDate = startDate, status: RequestRow["status"] = "pending"): RequestRow => ({ id, employeeId, startDate, endDate, status });
const LOCS = { theo: ["HS"], owen: ["HS"], nadia: ["HS"], ingrid: ["HS", "MR"], marcus: ["KITCHEN"], nobody: [] };
const NAMES: Record<string, string> = { theo: "Theo Lund", owen: "Owen Marsh", nadia: "Nadia Ruiz", ingrid: "Ingrid Vale", marcus: "Marcus Bell" };
const nameOf = (id: string) => NAMES[id] ?? id;

describe("groupByWeek", () => {
  it("puts each request under the Monday of the week it starts in, keeping the order", () => {
    const groups = groupByWeek([r(1, "theo", "2026-11-25"), r(2, "owen", "2026-11-29"), r(3, "nadia", "2026-11-30"), r(4, "ingrid", "2026-12-24")]);
    expect(groups.map((g) => [g.weekStart, g.rows.map((x) => x.id)])).toEqual([
      ["2026-11-23", [1, 2]],
      ["2026-11-30", [3]],
      ["2026-12-21", [4]],
    ]);
  });
  it("labels this week and next week", () => {
    expect(weekLabel("2026-11-16", "2026-11-17")).toBe("Week of Mon Nov 16 · this week");
    expect(weekLabel("2026-11-23", "2026-11-17")).toBe("Week of Mon Nov 23 · next week");
    expect(weekLabel("2026-11-30", "2026-11-17")).toBe("Week of Mon Nov 30");
    expect(weekLabel("2027-01-04", "2026-11-17")).toBe("Week of Mon Jan 4, 2027");
  });
});

describe("alsoOff — four overlapping requests", () => {
  const all = [
    r(1, "theo", "2026-11-25", "2026-11-29"),
    r(2, "owen", "2026-11-26", "2026-11-27"),
    r(3, "nadia", "2026-11-26", "2026-11-26", "approved"),
    r(4, "ingrid", "2026-11-27", "2026-11-29"),
    r(5, "marcus", "2026-11-26", "2026-11-26", "approved"),
    r(6, "owen", "2026-11-25", "2026-11-25", "declined"),
  ];
  it("lists the others off on the same days at the same location, approved first", () => {
    const others = alsoOff(all[0], all, LOCS);
    expect(others.map((o) => [o.employeeId, o.status, o.from, o.to])).toEqual([
      ["nadia", "approved", "2026-11-26", "2026-11-26"],
      ["owen", "pending", "2026-11-26", "2026-11-27"],
      ["ingrid", "pending", "2026-11-27", "2026-11-29"],
    ]);
    expect(alsoOffText(all[0], others, nameOf)).toBe("Also off in those days: Nadia Ruiz (Nov 26), Owen Marsh (Nov 26–27, pending), Ingrid Vale (Nov 27–29, pending)");
  });
  it("a one-day request reads 'that day' and needs no dates", () => {
    const others = alsoOff(all[2], all, LOCS);
    expect(alsoOffText(all[2], others, nameOf)).toBe("Also off that day: Theo Lund (pending), Owen Marsh (pending)");
  });
  it("leaves out other locations, declined requests and the person's own other requests", () => {
    const ids = alsoOff(all[1], all, LOCS).map((o) => o.employeeId);
    expect(ids).not.toContain("marcus");
    expect(ids).not.toContain("owen");
    expect(alsoOff(all[4], all, LOCS)).toEqual([]);
  });
  it("says nothing when nobody else is off, or the person is on no area's schedule", () => {
    expect(alsoOffText(all[4], [], nameOf)).toBeNull();
    expect(alsoOff(r(9, "nobody", "2026-11-26"), all, LOCS)).toEqual([]);
  });
  it("two requests by one other person count once, across both", () => {
    const mine = r(10, "theo", "2026-12-01", "2026-12-05");
    const others = alsoOff(mine, [mine, r(11, "owen", "2026-12-01", "2026-12-02"), r(12, "owen", "2026-12-04", "2026-12-04", "approved")], LOCS);
    expect(others).toEqual([{ employeeId: "owen", status: "approved", from: "2026-12-01", to: "2026-12-04" }]);
  });
});

describe("defaultLocation", () => {
  it("a manager who sees one location opens on it", () => {
    expect(defaultLocation(["HS"], ["HS"], null)).toBe("HS");
    expect(defaultLocation(["HS"], ["HS"], "MR")).toBe("HS");
  });
  it("an admin opens on the location chosen last, else all", () => {
    expect(defaultLocation(null, ["HS", "MR"], "MR")).toBe("MR");
    expect(defaultLocation([], ["HS", "MR"], null)).toBe("all");
    expect(defaultLocation(null, ["HS", "MR"], "GONE")).toBe("all");
    expect(defaultLocation(["HS", "MR"], ["HS", "MR"], null)).toBe("all");
  });
});

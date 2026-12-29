import { describe, expect, it } from "vitest";
import { groupWarnings, summarizeWarnings, type ShiftWarning } from "@/lib/guardrails/engine";
import { isBeingSent } from "@/lib/publish-scope";

const ot = (h: string): ShiftWarning => ({ type: "overtime", severity: "red", message: `Owen Marsh is scheduled ${h}h this week (overtime above 40h)` });
const run7: ShiftWarning = { type: "consecutive_days", severity: "red", message: "Owen Marsh is scheduled 7 days in a row" };
const near: ShiftWarning = { type: "overtime", severity: "warn", message: "Marcus Bell is at 38.0h this week (approaching 40h overtime)" };

const jakeWeek = Array.from({ length: 7 }, (_, i) => ({ id: `j${i}`, warnings: [ot("44.5"), run7] }));
const timWeek = Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, warnings: [near] }));

describe("groupWarnings", () => {
  it("folds a weekly fact repeated on every shift into one line", () => {
    const facts = groupWarnings([...jakeWeek, ...timWeek]);
    expect(facts.map((f) => [f.severity, f.message, f.shiftIds.length])).toEqual([
      ["red", "Owen Marsh is scheduled 44.5h this week (overtime above 40h)", 7],
      ["red", "Owen Marsh is scheduled 7 days in a row", 7],
      ["warn", "Marcus Bell is at 38.0h this week (approaching 40h overtime)", 5],
    ]);
  });

  it("keeps different facts apart even for one person", () => {
    const facts = groupWarnings([{ id: "a", warnings: [ot("41.0")] }, { id: "b", warnings: [ot("44.5")] }]);
    expect(facts).toHaveLength(2);
  });

  it("puts red before amber whatever the input order", () => {
    const facts = groupWarnings([{ id: "a", warnings: [near] }, { id: "b", warnings: [run7] }]);
    expect(facts.map((f) => f.severity)).toEqual(["red", "warn"]);
  });

  it("summary counts facts, not shift-warnings (19 red lines were 2 facts)", () => {
    expect(summarizeWarnings([...jakeWeek, ...timWeek])).toEqual({
      total: 3,
      red: 2,
      byType: { overtime: 2, consecutive_days: 1 },
    });
  });

  it("returns nothing for shifts without warnings", () => {
    expect(groupWarnings([{ id: "a", warnings: [] }])).toEqual([]);
  });
});

describe("isBeingSent — mirrors publish.ts", () => {
  const base = { startAt: "2026-12-08T14:00:00Z", squareShiftId: null as string | null, status: "draft" };
  it("sends drafts and edited published shifts", () => {
    expect(isBeingSent(base)).toBe(true);
    expect(isBeingSent({ ...base, squareShiftId: "SQ1", status: "edited_after_publish" })).toBe(true);
  });
  it("skips published and deleted shifts", () => {
    expect(isBeingSent({ ...base, squareShiftId: "SQ1", status: "published" })).toBe(false);
    expect(isBeingSent({ ...base, deleted: true })).toBe(false);
  });
  it("applies the date range the way publish.ts does (UTC day bounds)", () => {
    expect(isBeingSent(base, "2026-12-08", "2026-12-08")).toBe(true);
    expect(isBeingSent(base, "2026-12-09", "2026-12-13")).toBe(false);
    expect(isBeingSent(base, "2026-12-01", "2026-12-07")).toBe(false);
  });
});

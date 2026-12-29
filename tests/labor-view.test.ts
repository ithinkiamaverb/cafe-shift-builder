import { describe, expect, it } from "vitest";
import { dollars, locationDay, signedHours, weekHours } from "@/lib/labor-view";

describe("locationDay — the whole location's day, not one area's", () => {
  it("adds the other areas' cost before dividing by expected sales", () => {
    const d = locationDay(19_000, 12_000, 100_000, null);
    expect(d.costCents).toBe(31_000);
    expect(d.pct).toBe(31);
    expect(d.tone).toBe("none"); // no target set → no colour
  });

  it("colours against the location target", () => {
    expect(locationDay(28_000, 0, 100_000, 30).tone).toBe("under");
    expect(locationDay(30_000, 0, 100_000, 30).tone).toBe("under");
    expect(locationDay(33_000, 0, 100_000, 30).tone).toBe("near");
    expect(locationDay(34_000, 0, 100_000, 30).tone).toBe("over");
  });

  it("gives no percent when there is no sales figure", () => {
    expect(locationDay(10_000, 5_000, null, 30)).toEqual({ costCents: 15_000, pct: null, tone: "none" });
    expect(locationDay(10_000, 5_000, 0, 30).pct).toBeNull();
  });
});

describe("weekHours — scheduled against the 5-week average", () => {
  const comp = (hours: number, source: "actual" | "scheduled" = "actual", sampleCount = 5) => ({
    hours,
    source,
    sampleCount,
  });

  it("matches a sample café week of 11-16", () => {
    const comps = [51.5, 51.5, 51.5, 51.5, 51.5, 51.5, 51.4].map((h) => comp(h));
    const w = weekHours(405.5, comps);
    expect(w.average).toBeCloseTo(360.4, 5);
    expect(signedHours(w.difference!)).toBe("+45.1 h");
    expect(w.source).toBe("actual");
  });

  it("skips days with no sample and says when any day fell back to scheduled hours", () => {
    const w = weekHours(40, [comp(10), comp(0, "scheduled", 0), comp(12, "scheduled", 2)]);
    expect(w.average).toBe(22);
    expect(w.source).toBe("scheduled");
  });

  it("has no average when no day has a sample", () => {
    expect(weekHours(40, [comp(0, "scheduled", 0)])).toEqual({
      scheduled: 40,
      average: null,
      difference: null,
      source: null,
    });
  });
});

describe("formatting", () => {
  it("signs hours both ways", () => {
    expect(signedHours(-3)).toBe("−3.0 h");
    expect(signedHours(0.04)).toBe("0.0 h");
  });
  it("prints whole dollars with a separator", () => {
    expect(dollars(114_049)).toBe("$1,140");
  });
});

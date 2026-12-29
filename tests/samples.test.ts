import { describe, it, expect } from "vitest";
import { sameWeekdaySamples } from "@/lib/time";

describe("sameWeekdaySamples", () => {
  it("returns the previous 5 same weekdays for a past/current week", () => {
    expect(sameWeekdaySamples("2026-06-08", "2026-06-12")).toEqual([
      "2026-06-01",
      "2026-05-25",
      "2026-05-18",
      "2026-05-11",
      "2026-05-04",
    ]);
  });

  it("skips future candidates when building two weeks ahead", () => {
    expect(sameWeekdaySamples("2026-06-22", "2026-06-12")).toEqual([
      "2026-06-08",
      "2026-06-01",
      "2026-05-25",
      "2026-05-18",
      "2026-05-11",
    ]);
  });

  it("excludes today itself (day still in progress)", () => {
    const samples = sameWeekdaySamples("2026-06-19", "2026-06-12");
    expect(samples[0]).toBe("2026-06-05");
    expect(samples).not.toContain("2026-06-12");
  });

  it("respects the lookback cap", () => {
    // far-future view date with tiny lookback: candidates all in the future
    expect(sameWeekdaySamples("2026-09-07", "2026-06-12", 5, 4)).toEqual([]);
  });
});

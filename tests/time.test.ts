import { describe, it, expect } from "vitest";
import { addLocalDays, localToUtc, utcToLocalTime } from "@/lib/time";

const TZ = "America/Denver";

describe("addLocalDays", () => {
  it("keeps 06:30 across the November fall-back (copy previous week)", () => {
    const out = addLocalDays(localToUtc("2026-10-26", "06:30", TZ), 7, TZ);
    expect(out.toISOString()).toBe("2026-11-02T13:30:00.000Z");
    expect(utcToLocalTime(out, TZ)).toBe("06:30");
  });

  it("keeps 06:30 across the March spring-forward", () => {
    // Mon 2027-03-08 06:30 MST → Mon 2027-03-15 06:30 MDT, not 07:30
    const out = addLocalDays(localToUtc("2027-03-08", "06:30", TZ), 7, TZ);
    expect(out.toISOString()).toBe("2027-03-15T12:30:00.000Z");
  });

  it("is plain +7 days when no DST change falls in between", () => {
    const start = localToUtc("2026-11-02", "12:30", TZ);
    expect(addLocalDays(start, 7, TZ).getTime() - start.getTime()).toBe(7 * 24 * 3_600_000);
  });
});

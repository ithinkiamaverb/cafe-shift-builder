import { describe, expect, it } from "vitest";
import { groupWarnings, MAX_SHIFT_HOURS, shiftLengthWarning } from "@/lib/guardrails/engine";
import { localToUtc } from "@/lib/time";

const tz = "America/Denver";
const at = (date: string, time: string) => localToUtc(date, time, tz);

describe("shiftLengthWarning", () => {
  it("flags the Mill Road Sat 12/19 typo: 7:30p → Sun 1:30p, 18 hours", () => {
    const w = shiftLengthWarning({ startAt: at("2026-12-19", "19:30"), endAt: at("2026-12-20", "13:30") }, tz);
    expect(w).toEqual({
      type: "shift_length",
      severity: "red",
      message: "Sat 12/19 7:30p → Sun 1:30p runs past midnight (18 h) — check AM/PM",
    });
  });

  it("leaves an ordinary shift alone, and the Sunday 7:30a–1:30p beside it", () => {
    expect(shiftLengthWarning({ startAt: at("2026-12-20", "07:30"), endAt: at("2026-12-20", "13:30") }, tz)).toBeNull();
    expect(shiftLengthWarning({ startAt: at("2026-12-14", "06:00"), endAt: at("2026-12-14", "18:00") }, tz)).toBeNull(); // exactly 12 h
  });

  it("flags a same-day shift over 12 hours", () => {
    const w = shiftLengthWarning({ startAt: at("2026-12-14", "06:00"), endAt: at("2026-12-14", "19:00") }, tz);
    expect(w?.message).toBe(`Mon 12/14 6a → 7p is 13 h long — check AM/PM`);
    expect(MAX_SHIFT_HOURS).toBe(12);
  });

  it("flags a short shift that crosses midnight, but not one ending at midnight", () => {
    expect(shiftLengthWarning({ startAt: at("2026-12-18", "22:00"), endAt: at("2026-12-19", "02:00") }, tz)?.message).toBe(
      "Fri 12/18 10p → Sat 2a runs past midnight (4 h) — check AM/PM",
    );
    expect(shiftLengthWarning({ startAt: at("2026-12-18", "18:00"), endAt: at("2026-12-19", "00:00") }, tz)).toBeNull();
  });

  it("keeps two such shifts as two facts", () => {
    const a = shiftLengthWarning({ startAt: at("2026-12-19", "19:30"), endAt: at("2026-12-20", "13:30") }, tz)!;
    const b = shiftLengthWarning({ startAt: at("2026-12-15", "19:15"), endAt: at("2026-12-16", "13:45") }, tz)!;
    expect(groupWarnings([{ id: "a", warnings: [a] }, { id: "b", warnings: [b] }])).toHaveLength(2);
  });
});

describe("shiftSpan (the form and the shift routes share it)", () => {
  it("reads an end at or before the start as the next day", async () => {
    const { shiftSpan } = await import("@/lib/time");
    const typo = shiftSpan("2026-12-19", "19:30", "13:30", tz);
    expect((typo.endAt.getTime() - typo.startAt.getTime()) / 3_600_000).toBe(18);
    expect(shiftLengthWarning(typo, tz)?.message).toBe("Sat 12/19 7:30p → Sun 1:30p runs past midnight (18 h) — check AM/PM");
    const fixed = shiftSpan("2026-12-19", "07:30", "13:30", tz);
    expect(shiftLengthWarning(fixed, tz)).toBeNull();
  });
});

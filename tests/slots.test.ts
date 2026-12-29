import { describe, it, expect } from "vitest";
import {
  dayTypeOf,
  expandPattern,
  formatSlotNote,
  matchShiftsToSlots,
  parseSlotNote,
  pickPayJob,
  rankCandidates,
  slotRows,
  type CandidateInput,
  type MatchShift,
  type SlotDef,
} from "@/lib/slots";
import type { GuardrailContext } from "@/lib/guardrails/engine";

const WEEK = ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16", "2026-10-17", "2026-10-18"];
const REG = 1;
const BAR = 2;

const slot = (id: number, dayType: "weekday" | "weekend", label: string, positionId: number, startTime: string, endTime: string): SlotDef => ({
  id,
  dayType,
  label,
  positionId,
  startTime,
  endTime,
  breakMin: 0,
  squareJobId: "BARISTA",
  sortOrder: 0,
});
const PATTERN = [
  slot(1, "weekday", "Opening Register", REG, "06:30", "13:00"),
  slot(2, "weekday", "Opening Barista", BAR, "06:30", "13:00"),
  slot(3, "weekday", "Closing Register", REG, "12:30", "19:00"),
  slot(4, "weekend", "Opening Register", REG, "07:30", "13:30"),
];

describe("dayTypeOf / expandPattern / slotRows", () => {
  it("Sat and Sun are the weekend", () => {
    expect(WEEK.map(dayTypeOf)).toEqual(["weekday", "weekday", "weekday", "weekday", "weekday", "weekend", "weekend"]);
  });

  it("expands weekday slots Mon–Fri and weekend slots Sat–Sun, flagging skipped days", () => {
    const inst = expandPattern(PATTERN, WEEK, ["1|2026-10-14"]);
    expect(inst.filter((i) => i.slotId === 1).map((i) => i.date)).toEqual(WEEK.slice(0, 5));
    expect(inst.filter((i) => i.slotId === 4).map((i) => i.date)).toEqual(WEEK.slice(5));
    expect(inst.find((i) => i.key === "1|2026-10-14")?.skipped).toBe(true);
    expect(inst).toHaveLength(5 * 3 + 2);
  });

  it("a slot limited to some days only appears on those days (Kitchen Friday extras)", () => {
    const friOnly = { ...slot(9, "weekday", "Line 4", 5, "09:00", "15:30"), daysOfWeek: [5] };
    expect(expandPattern([friOnly], WEEK, []).map((i) => i.date)).toEqual(["2026-10-16"]);
    const tueToFri = { ...slot(8, "weekday", "Line 3", 5, "10:00", "15:30"), daysOfWeek: [2, 3, 4, 5] };
    expect(expandPattern([tueToFri], WEEK, []).map((i) => i.date)).toEqual(WEEK.slice(1, 5));
  });

  it("one row per label, weekday and weekend sharing a row, by start time", () => {
    expect(slotRows(PATTERN).map((r) => r.label)).toEqual(["Opening Barista", "Opening Register", "Closing Register"]);
  });
});

describe("slotRows ordering", () => {
  it("keeps numbered rows in order even when a later number starts earlier on some day", () => {
    const rows = slotRows([
      { ...slot(1, "weekday", "Line 2", 5, "09:00", "15:30"), sortOrder: 1 },
      { ...slot(2, "weekday", "Line 3", 5, "10:00", "15:30"), sortOrder: 2 },
      { ...slot(3, "weekday", "Line 4", 5, "09:00", "15:30"), sortOrder: 3 },
      { ...slot(4, "weekend", "Line 3", 5, "09:00", "15:30"), sortOrder: 7 },
    ]);
    expect(rows.map((r) => r.label)).toEqual(["Line 2", "Line 3", "Line 4"]);
  });
});

describe("slot notes", () => {
  it("format and parse round-trip, keeping the manager's own note", () => {
    expect(formatSlotNote("Opening Register")).toBe("Opening Register");
    expect(formatSlotNote("Opening Register", "keys from Hugo")).toBe("Opening Register · keys from Hugo");
    const labels = ["Opening Register", "Opening Barista"];
    expect(parseSlotNote("Opening Register · keys from Hugo", labels)).toEqual({ label: "Opening Register", rest: "keys from Hugo" });
    expect(parseSlotNote("opening register", labels)).toEqual({ label: "Opening Register", rest: null });
    expect(parseSlotNote("Work From Home", labels)).toEqual({ label: null, rest: "Work From Home" });
    expect(parseSlotNote(null, labels)).toEqual({ label: null, rest: null });
  });
});

describe("matchShiftsToSlots", () => {
  const inst = expandPattern(PATTERN, WEEK, []);
  const sh = (id: string, date: string, start: string, end: string, over: Partial<MatchShift> = {}): MatchShift => ({
    id,
    employeeId: `p-${id}`,
    slotId: null,
    date,
    startTime: start,
    endTime: end,
    note: null,
    ...over,
  });

  it("explicit slotId wins", () => {
    const r = matchShiftsToSlots(inst, [sh("a", "2026-10-12", "08:00", "12:00", { slotId: 3 })], new Map());
    expect(r.byInstance.get("3|2026-10-12")).toEqual({ shiftId: "a", kind: "explicit" });
  });

  it("infers by time within ±30 min (a Lead's 6:30 shift fills an opening slot); outside tolerance goes to other", () => {
    const r = matchShiftsToSlots(
      inst,
      [sh("a", "2026-10-12", "06:45", "13:00"), sh("b", "2026-10-12", "09:00", "15:30")],
      new Map(),
    );
    const opening = ["1|2026-10-12", "2|2026-10-12"].map((k) => r.byInstance.get(k)?.shiftId);
    expect(opening).toContain("a");
    expect(r.other).toEqual(["b"]); // the mid shift has no mid slot in this pattern
  });

  it("note label beats time when two slots share a window", () => {
    const r = matchShiftsToSlots(
      inst,
      [sh("a", "2026-10-12", "06:30", "13:00", { note: "Opening Register" }), sh("b", "2026-10-12", "06:30", "13:00", { note: "Opening Barista" })],
      new Map(),
    );
    expect(r.byInstance.get("1|2026-10-12")?.shiftId).toBe("a");
    expect(r.byInstance.get("2|2026-10-12")?.shiftId).toBe("b");
  });

  it("uses position skills to break a tie", () => {
    const skills = new Map([["p-a", new Set([BAR])], ["p-b", new Set([REG])]]);
    const r = matchShiftsToSlots(inst, [sh("a", "2026-10-12", "06:30", "13:00"), sh("b", "2026-10-12", "06:30", "13:00")], skills);
    expect(r.byInstance.get("2|2026-10-12")?.shiftId).toBe("a");
    expect(r.byInstance.get("1|2026-10-12")?.shiftId).toBe("b");
    expect(r.byInstance.get("1|2026-10-12")?.kind).toBe("inferred");
  });

  it("someone with recorded skills is only matched to slots for those positions", () => {
    const dishOnly = new Map([["p-a", new Set([99])]]); // has skills, none of them Register/Barista
    const r = matchShiftsToSlots(inst, [sh("a", "2026-10-12", "06:30", "13:00")], dishOnly);
    expect([...r.byInstance.values()]).toEqual([]);
    expect(r.other).toEqual(["a"]);
  });

  it("gives a shift to the slot it fits best, not the first one checked (Dish 9–4 → Dish, not Mid 9–3:30)", () => {
    const pattern = [
      { ...slot(10, "weekday", "Mid", 3, "09:00", "15:30"), squareJobId: "BARISTA" },
      { ...slot(11, "weekday", "Dish", 4, "09:00", "16:00"), squareJobId: "DISH" },
    ];
    const r = matchShiftsToSlots(expandPattern(pattern, ["2026-10-14"], []), [sh("k", "2026-10-14", "09:00", "16:00", { squareJobId: "DISH" })], new Map());
    expect(r.byInstance.get("11|2026-10-14")?.shiftId).toBe("k");
    expect(r.byInstance.has("10|2026-10-14")).toBe(false);
  });

  it("never infers into a skipped instance", () => {
    const skipped = expandPattern(PATTERN, WEEK, ["3|2026-10-12"]);
    const r = matchShiftsToSlots(skipped, [sh("a", "2026-10-12", "12:30", "19:00")], new Map());
    expect(r.byInstance.has("3|2026-10-12")).toBe(false);
    expect(r.other).toEqual(["a"]);
  });
});

describe("rankCandidates", () => {
  const ctx = (name: string, over: Partial<GuardrailContext> = {}): GuardrailContext => ({
    timezone: "America/Denver",
    otherShifts: [],
    timeOff: [],
    availability: [],
    maxHoursPerWeek: null,
    taggedToArea: true,
    employeeName: name,
    ...over,
  });
  const person = (id: string, over: Partial<CandidateInput> = {}): CandidateInput => ({
    employeeId: id,
    name: id,
    skills: new Set([REG]),
    weekHours: 10,
    preferredHours: null,
    ctx: ctx(id),
    ...over,
  });
  const inst = { positionId: REG, startAt: new Date("2026-10-12T12:30:00Z"), endAt: new Date("2026-10-12T19:00:00Z"), breakMin: 0 };

  it("offers only people with the position skill", () => {
    const r = rankCandidates(inst, [person("reg"), person("bar", { skills: new Set([BAR]) })]);
    expect(r.map((c) => c.employeeId)).toEqual(["reg"]);
  });

  it("lists approved time off last as blocked; pending time off is a warning, not a block", () => {
    const off = { startDate: "2026-10-12", endDate: "2026-10-12", startTime: null, endTime: null };
    const r = rankCandidates(inst, [
      person("approved", { ctx: ctx("approved", { timeOff: [{ ...off, status: "approved" }] }) }),
      person("pending", { ctx: ctx("pending", { timeOff: [{ ...off, status: "pending" }] }) }),
      person("free"),
    ]);
    expect(r.map((c) => [c.employeeId, c.blocked])).toEqual([
      ["free", false],
      ["pending", false],
      ["approved", true],
    ]);
  });

  it("blocks someone outside their Square availability", () => {
    const tueOnly = [{ dayOfWeek: 2, startDate: null, endDate: null, startTime: null, endTime: null, type: "available" as const }];
    const r = rankCandidates(inst, [person("tue", { ctx: ctx("tue", { availability: tueOnly }) })]);
    expect(r[0].blocked).toBe(true);
  });

  it("prefers people furthest below their preferred hours, then fewest hours", () => {
    const r = rankCandidates(inst, [
      person("near", { weekHours: 28, preferredHours: 30 }),
      person("far", { weekHours: 10, preferredHours: 30 }),
      person("none", { weekHours: 5, preferredHours: null }),
    ]);
    expect(r.map((c) => c.employeeId)).toEqual(["far", "near", "none"]);
  });
});

describe("pickPayJob", () => {
  const jobs = [
    { squareJobId: "BARISTA", hourlyRateCents: 1500 },
    { squareJobId: "LEAD", hourlyRateCents: 1800 },
    { squareJobId: "COOK", hourlyRateCents: 2000 },
  ];
  it("uses the person's own highest-paid job that the area covers (a Lead stays a Lead)", () => {
    expect(pickPayJob(jobs, ["BARISTA", "LEAD"], "BARISTA", null)).toBe("LEAD");
  });
  it("falls back to the slot's job, then the area default", () => {
    expect(pickPayJob([], ["BARISTA"], "BARISTA", "X")).toBe("BARISTA");
    expect(pickPayJob([], ["BARISTA"], null, "X")).toBe("X");
  });
  it("an area with no job list accepts any of the person's jobs", () => {
    expect(pickPayJob(jobs, null, "BARISTA", null)).toBe("COOK");
  });
});

describe("matchShiftsToSlots — pay job weighting", () => {
  const SRV = 3;
  const k = (id: number, label: string, positionId: number, start: string, end: string, job: string): SlotDef => ({
    id, dayType: "weekday", label, positionId, startTime: start, endTime: end, breakMin: 0, squareJobId: job, sortOrder: 0,
  });
  const inst = expandPattern(
    [k(81, "Opening Barista", BAR, "06:30", "14:00", "BARISTA"), k(77, "Opening Server", SRV, "06:45", "14:30", "SERVER")],
    ["2026-10-12"],
    [],
  );
  const sh = (id: string, start: string, end: string, job: string): MatchShift => ({
    id, employeeId: id, slotId: null, date: "2026-10-12", startTime: start, endTime: end, note: null, squareJobId: job,
  });

  it("a Barista-paid shift beats a closer-fitting Lead shift for the Barista slot", () => {
    const r = matchShiftsToSlots(inst, [sh("lead", "06:30", "14:00", "LEAD"), sh("barista", "06:45", "14:15", "BARISTA")], new Map());
    expect(r.byInstance.get("81|2026-10-12")?.shiftId).toBe("barista");
  });

  it("a Server-paid shift is not read as the Barista slot when the Server slot fits", () => {
    const r = matchShiftsToSlots(inst, [sh("server", "06:30", "14:00", "SERVER")], new Map());
    expect(r.byInstance.get("77|2026-10-12")?.shiftId).toBe("server");
    expect(r.byInstance.get("81|2026-10-12")).toBeUndefined();
  });
});

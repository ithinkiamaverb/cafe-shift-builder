import { describe, it, expect } from "vitest";
import { unavailableOn, type AvailabilityEntry } from "@/app/builder/types";

const MON = "2026-06-15";
const TUE = "2026-06-16";
const e = (p: Partial<AvailabilityEntry>): AvailabilityEntry => ({
  employeeId: "ana", dayOfWeek: null, startDate: null, endDate: null, startTime: null, endTime: null, type: "available", ...p,
});

describe("unavailableOn (Builder week grid gray)", () => {
  it("grays a weekday with no Square window when windows are set", () => {
    const av = [e({ dayOfWeek: 1, startTime: "06:00", endTime: "14:00" })];
    expect(unavailableOn(av, "ana", TUE)?.startTime).toBeNull();
  });
  it("leaves a partial day unshaded", () => {
    const av = [e({ dayOfWeek: 1, startTime: "06:00", endTime: "14:00" })];
    expect(unavailableOn(av, "ana", MON)).toBeUndefined();
  });
  it("leaves 'not set' unshaded", () => {
    expect(unavailableOn([], "ana", TUE)).toBeUndefined();
  });
  it("ignores other people's windows", () => {
    const av = [e({ employeeId: "ben", dayOfWeek: 1 })];
    expect(unavailableOn(av, "ana", TUE)).toBeUndefined();
  });
  it("keeps a manual unavailable rule with its times", () => {
    const av = [e({ dayOfWeek: 2, startTime: "12:00", endTime: "20:00", type: "unavailable" })];
    expect(unavailableOn(av, "ana", TUE)?.startTime).toBe("12:00");
  });
});

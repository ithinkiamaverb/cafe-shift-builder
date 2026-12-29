import { describe, it, expect } from "vitest";
import { stripModLine } from "@/lib/notes";

describe("stripModLine", () => {
  it("empties a note that is only a MOD line", () => {
    expect(stripModLine("MOD: Marcus")).toBeNull();
    expect(stripModLine("MOD: Rosa (by phone)")).toBeNull();
  });

  it("keeps the position label in front of the MOD line", () => {
    expect(stripModLine("Closing Toast · MOD: Marcus")).toBe("Closing Toast");
    expect(stripModLine("Opening Register · MOD: Hugo (by phone)")).toBe("Opening Register");
    expect(stripModLine("Mid · MOD: Dana")).toBe("Mid");
  });

  it("keeps a manager's own text and drops a hand-typed MOD line on its own line", () => {
    expect(stripModLine("Priya shadow shift @Aves\nMOD: HS phone")).toBe("Priya shadow shift @Aves");
    expect(stripModLine("Priya shadow shift @Aves · MOD: Rosa")).toBe("Priya shadow shift @Aves");
  });

  it("keeps text on either side of a MOD segment", () => {
    expect(stripModLine("MOD: Dana · Opening Barista")).toBe("Opening Barista");
    expect(stripModLine("bring keys\nMOD: Ravi\ncash count")).toBe("bring keys\ncash count");
  });

  it("returns a note with no MOD segment exactly as it was", () => {
    expect(stripModLine("Opening Barista")).toBe("Opening Barista");
    expect(stripModLine("shadow shift")).toBe("shadow shift");
    expect(stripModLine("line one\nline two")).toBe("line one\nline two");
    expect(stripModLine("Model training at 2")).toBe("Model training at 2"); // "Mod" without the colon is not a MOD line
  });

  it("passes empty notes through", () => {
    expect(stripModLine(null)).toBeNull();
    expect(stripModLine(undefined)).toBeNull();
    expect(stripModLine("")).toBe("");
  });

  it("is case-insensitive about the MOD tag", () => {
    expect(stripModLine("Closing · mod: Marcus")).toBe("Closing");
  });
});

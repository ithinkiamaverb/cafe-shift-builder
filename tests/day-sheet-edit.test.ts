import { describe, expect, it } from "vitest";
import { cleanSheet, listInsert, listRemove, listSet } from "@/lib/day-sheet/edit";
import { emptySheet } from "@/lib/day-sheet/types";

describe("day-sheet list edits", () => {
  it("sets, inserts and removes without touching the input", () => {
    const xs = ["a", "b", "c"];
    expect(listSet(xs, 1, "B")).toEqual(["a", "B", "c"]);
    expect(listInsert(xs, 1)).toEqual(["a", "", "b", "c"]);
    expect(listInsert(xs, 3)).toEqual(["a", "b", "c", ""]);
    expect(listRemove(xs, 0)).toEqual(["b", "c"]);
    expect(xs).toEqual(["a", "b", "c"]);
  });
});

describe("cleanSheet", () => {
  it("trims lines, drops blanks and unnamed stations, keeps all 7 days", () => {
    const s = emptySheet();
    s.days["1"].zone = "  Mezzanine ";
    s.days["1"].stations[0].opening = [" Count the till ", "", "  "];
    s.days["1"].stations[1].name = "   ";
    s.back.fridges = ["Walk-in", ""];
    delete s.days["3"];
    const c = cleanSheet(s);
    expect(c.days["1"].zone).toBe("Mezzanine");
    expect(c.days["1"].stations[0].opening).toEqual(["Count the till"]);
    expect(c.days["1"].stations.map((st) => st.name)).toEqual(["Register", "Toast", "Float"]);
    expect(c.back.fridges).toEqual(["Walk-in"]);
    expect(Object.keys(c.days).sort()).toEqual(["0", "1", "2", "3", "4", "5", "6"]);
  });

  it("keeps the Kitchen's layout and sidework, trimmed, without empty sections", () => {
    const s = emptySheet();
    s.layout = "notes-left";
    s.days["5"].sidework = {
      open: [" Open Bar ", ""],
      sections: [
        { title: " Server 2 ", rightTitle: "Server 3 & 4", left: ["Booze Prep "], right: [""] },
        { title: "", left: [""], right: [] },
      ],
      close: ["Lobby"],
    };
    const c = cleanSheet(s);
    expect(c.layout).toBe("notes-left");
    expect(c.days["5"].sidework).toEqual({
      open: ["Open Bar"],
      sections: [{ title: "Server 2", rightTitle: "Server 3 & 4", left: ["Booze Prep"], right: [] }],
      close: ["Lobby"],
    });
    expect(c.days["1"].sidework).toBeUndefined();
  });
});

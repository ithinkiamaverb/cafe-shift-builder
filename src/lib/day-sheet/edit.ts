import { emptyDay, type DaySheet } from "./types";

/** List edits used by the in-place day-sheet editor. Pure: each returns a new array. */
export const listSet = (xs: string[], i: number, v: string): string[] => xs.map((x, j) => (j === i ? v : x));
export const listInsert = (xs: string[], i: number, v = ""): string[] => [...xs.slice(0, i), v, ...xs.slice(i)];
export const listRemove = <T>(xs: T[], i: number): T[] => xs.filter((_, j) => j !== i);

/** Trim every line and drop blank ones, stations without a name, and fill in missing weekdays. */
export function cleanSheet(sheet: DaySheet): DaySheet {
  const clean = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
  const days: DaySheet["days"] = {};
  for (let d = 0; d < 7; d++) {
    const day = sheet.days[String(d)] ?? emptyDay();
    days[String(d)] = {
      zone: day.zone.trim(),
      notes: clean(day.notes),
      orders: { delivered: clean(day.orders.delivered), placed: clean(day.orders.placed) },
      stations: day.stations
        .filter((s) => s.name.trim())
        .map((s) => ({
          name: s.name.trim(),
          opening: clean(s.opening),
          dayOpener: clean(s.dayOpener),
          dayCloser: clean(s.dayCloser),
          closing: clean(s.closing),
        })),
      ...(day.sidework && {
        sidework: {
          open: clean(day.sidework.open),
          sections: day.sidework.sections
            .map((s) => ({
              title: s.title.trim(),
              ...(s.rightTitle !== undefined && { rightTitle: s.rightTitle.trim() }),
              left: clean(s.left),
              right: clean(s.right),
            }))
            .filter((s) => s.title || s.rightTitle || s.left.length > 0 || s.right.length > 0),
          close: clean(day.sidework.close),
        },
      }),
    };
  }
  return { ...sheet, days, back: { fridges: clean(sheet.back.fridges), depositSteps: clean(sheet.back.depositSteps) } };
}

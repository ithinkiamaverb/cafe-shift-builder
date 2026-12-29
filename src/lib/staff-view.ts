export type StaffView = "shown" | "old_version" | "square_draft" | "not_sent";

export interface StaffViewShift {
  status: "draft" | "published" | "edited_after_publish";
  squareShiftId: string | null;
}

export function staffView(s: StaffViewShift): StaffView {
  if (s.status === "published") return "shown";
  if (s.status === "edited_after_publish") return "old_version";
  return s.squareShiftId ? "square_draft" : "not_sent";
}

/** The word on a shift chip, and its longer explanation. Null for a published shift (it keeps its ✓). */
export const STAFF_VIEW_LABEL: Record<StaffView, { word: string; title: string } | null> = {
  shown: null,
  old_version: {
    word: "changed — staff see the old one",
    title: "Changed since it was published. Staff still see the published version until you publish.",
  },
  square_draft: {
    word: "Square draft",
    title: "A draft in Square's own scheduler. Staff cannot see it until it is published.",
  },
  not_sent: {
    word: "not sent",
    title: "Made here and not published yet. Staff cannot see it.",
  },
};

export interface StaffViewSummary {
  total: number;
  shown: number;
  oldVersion: number;
  squareDraft: number;
  notSent: number;
  /** removed here, still in Square until the next publish */
  removedHere: number;
  /** true when staff see exactly what the grid shows */
  allSeen: boolean;
  /** "Staff see 35 of 39 shifts as shown" */
  headline: string;
  /** the parts that differ, e.g. ["2 changed — staff see the old version", "2 not sent"] */
  details: string[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summarizeStaffView(shifts: StaffViewShift[], removedHere = 0): StaffViewSummary {
  const count = (v: StaffView) => shifts.filter((s) => staffView(s) === v).length;
  const total = shifts.length;
  const shown = count("shown");
  const oldVersion = count("old_version");
  const squareDraft = count("square_draft");
  const notSent = count("not_sent");
  const allSeen = shown === total && removedHere === 0;

  const headline =
    total === 0
      ? "No shifts this week"
      : shown === total
        ? `Staff see all ${plural(total, "shift")} as shown`
        : `Staff see ${shown} of ${plural(total, "shift")} as shown`;

  const details: string[] = [];
  if (oldVersion) details.push(`${oldVersion} changed — staff see the old version`);
  if (squareDraft) details.push(`${plural(squareDraft, "Square draft")} staff cannot see`);
  if (notSent) details.push(`${notSent} not sent`);
  if (removedHere) details.push(`${removedHere} removed here, still in Square until you publish`);

  return { total, shown, oldVersion, squareDraft, notSent, removedHere, allSeen, headline, details };
}

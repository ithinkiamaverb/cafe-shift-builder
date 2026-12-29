import { addDaysStr, weekStartOf } from "@/lib/time";

export interface RequestRow {
  id: number;
  employeeId: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  status: "approved" | "pending" | "declined";
}

export interface WeekGroup<T> {
  weekStart: string; // the Monday
  rows: T[];
}

/** Rows under the Monday of the week each one starts in, in the order given. */
export function groupByWeek<T extends { startDate: string }>(rows: T[]): WeekGroup<T>[] {
  const groups: WeekGroup<T>[] = [];
  const byWeek = new Map<string, WeekGroup<T>>();
  for (const r of rows) {
    const weekStart = weekStartOf(r.startDate);
    let g = byWeek.get(weekStart);
    if (!g) {
      g = { weekStart, rows: [] };
      byWeek.set(weekStart, g);
      groups.push(g);
    }
    g.rows.push(r);
  }
  return groups;
}

/** "Week of Mon Nov 23" (with the year when it is not this year). */
export function weekLabel(weekStart: string, today: string): string {
  const d = new Date(`${weekStart}T12:00:00`);
  const sameYear = weekStart.slice(0, 4) === today.slice(0, 4);
  const text = d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
  const thisWeek = weekStartOf(today);
  const tag = weekStart === thisWeek ? " · this week" : weekStart === addDaysStr(thisWeek, 7) ? " · next week" : "";
  return `Week of Mon ${text}${tag}`;
}

export interface AlsoOff {
  employeeId: string;
  status: "approved" | "pending";
  /** the days of THIS request the other person is also off */
  from: string;
  to: string;
}

/**
 * The other people off during this request's days, who work at a location this person
 * works at. Approved first, then pending; declined requests do not count. A person with
 * no tagged location is compared with nobody (they are not on any area's schedule).
 */
export function alsoOff(request: RequestRow, all: RequestRow[], employeeLocations: Record<string, string[]>): AlsoOff[] {
  const mine = employeeLocations[request.employeeId] ?? [];
  if (mine.length === 0) return [];
  const byPerson = new Map<string, AlsoOff>();
  for (const other of all) {
    if (other.id === request.id || other.employeeId === request.employeeId) continue;
    if (other.status === "declined") continue;
    if (other.endDate < request.startDate || other.startDate > request.endDate) continue;
    if (!(employeeLocations[other.employeeId] ?? []).some((l) => mine.includes(l))) continue;
    const from = other.startDate > request.startDate ? other.startDate : request.startDate;
    const to = other.endDate < request.endDate ? other.endDate : request.endDate;
    const seen = byPerson.get(other.employeeId);
    if (!seen) byPerson.set(other.employeeId, { employeeId: other.employeeId, status: other.status, from, to });
    else {
      // two requests by one person: widen the days; approved wins over pending
      seen.from = from < seen.from ? from : seen.from;
      seen.to = to > seen.to ? to : seen.to;
      if (other.status === "approved") seen.status = "approved";
    }
  }
  return [...byPerson.values()].sort((a, b) => (a.status === b.status ? a.from.localeCompare(b.from) : a.status === "approved" ? -1 : 1));
}

const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function alsoOffText(request: RequestRow, others: AlsoOff[], nameOf: (employeeId: string) => string): string | null {
  if (others.length === 0) return null;
  const oneDay = request.startDate === request.endDate;
  const each = others.map((o) => {
    const notes: string[] = [];
    if (!oneDay && !(o.from === request.startDate && o.to === request.endDate)) {
      const sameMonth = o.from.slice(0, 7) === o.to.slice(0, 7);
      notes.push(o.from === o.to ? shortDay(o.from) : `${shortDay(o.from)}–${sameMonth ? Number(o.to.slice(8)) : shortDay(o.to)}`);
    }
    if (o.status === "pending") notes.push("pending");
    return `${nameOf(o.employeeId)}${notes.length ? ` (${notes.join(", ")})` : ""}`;
  });
  return `${oneDay ? "Also off that day" : "Also off in those days"}: ${each.join(", ")}`;
}

/**
 * The location the page opens on: a manager who sees one location gets it; anyone else
 * gets the one they last chose, if they can still see it; otherwise all.
 */
export function defaultLocation(managerLocationIds: string[] | null | undefined, visible: string[], remembered: string | null): string {
  if (managerLocationIds && managerLocationIds.length === 1 && visible.includes(managerLocationIds[0])) return managerLocationIds[0];
  if (remembered && visible.includes(remembered)) return remembered;
  return "all";
}

"use client";

import Link from "next/link";
import { useDroppable } from "@dnd-kit/core";
import ShiftChip from "./ShiftChip";
import { fmtDate } from "../ui/dates";
import { staffView } from "@/lib/staff-view";
import { dollars, locationDay } from "@/lib/labor-view";
import {
  fmtTime,
  localDate,
  shiftCostCents,
  shiftPaidHours,
  timeOffCovering,
  unavailableOn,
  type Bundle,
  type ExternalShift,
  type Shift,
} from "./types";

export function cellId(employeeId: string | null, date: string) {
  return `cell|${employeeId ?? "open"}|${date}`;
}
export function parseCellId(id: string): { employeeId: string | null; date: string } | null {
  const [tag, emp, date] = id.split("|");
  if (tag !== "cell") return null;
  return { employeeId: emp === "open" ? null : emp, date };
}

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Week-grid frame, shared with the Roles view. All seven days fit from 1024px up, so there the
 * page scrolls and the day headers stick under the top bar; below that the card scrolls
 * sideways and the names stick to its left edge.
 */
export const GRID_CARD = "card overflow-x-auto lg:overflow-visible";
export const GRID_COLS =
  "grid min-w-[893px] grid-cols-[7.5rem_repeat(7,minmax(6.9rem,1fr))] sm:min-w-[944px] sm:grid-cols-[10rem_repeat(7,minmax(7rem,1fr))]";
export const STICKY_HEAD = "bg-white lg:sticky lg:top-[49px] lg:z-20";
export const STICKY_NAME = "sticky left-0 z-10 lg:static";

export default function WeekGrid({
  bundle,
  showAll,
  onlyUnseen = false,
  selectedShiftId,
  onSelectShift,
  onEditShift,
  onCreateAt,
  onHoverCell,
  onDayClick,
  onAddNote,
  onDeleteNote,
}: {
  bundle: Bundle;
  showAll: boolean;
  onlyUnseen?: boolean;
  selectedShiftId: string | null;
  onSelectShift: (s: Shift) => void;
  onEditShift: (s: Shift) => void;
  onCreateAt: (employeeId: string | null, date: string) => void;
  onHoverCell: (employeeId: string | null, date: string) => void;
  onDayClick: (date: string) => void;
  onAddNote: (date: string) => void;
  onDeleteNote: (id: number) => void;
}) {
  const tz = bundle.location.timezone;
  // With "only what staff can't see yet" on, a person holding such a shift gets a row even
  // when not tagged to this area, so the switch never shows an empty grid beside a count.
  const unseenHolders = new Set(
    onlyUnseen ? bundle.shifts.filter((s) => s.employeeId && staffView(s) !== "shown").map((s) => s.employeeId!) : [],
  );
  const rows = showAll
    ? bundle.locationEmployees
    : [
        ...bundle.employees,
        ...bundle.locationEmployees.filter((e) => unseenHolders.has(e.id) && !bundle.employees.some((t) => t.id === e.id)),
      ];
  const taggedIds = new Set(bundle.employees.map((e) => e.id));

  const shiftsByCell = new Map<string, Shift[]>();
  for (const s of bundle.shifts) {
    if (onlyUnseen && staffView(s) === "shown") continue;
    const key = cellId(s.employeeId, localDate(s.startAt, tz));
    shiftsByCell.set(key, [...(shiftsByCell.get(key) ?? []), s]);
  }
  for (const list of shiftsByCell.values()) {
    list.sort((a, b) => a.startAt.localeCompare(b.startAt));
  }

  const dayTotals = (date: string) => {
    const dayShifts = bundle.shifts.filter((s) => localDate(s.startAt, tz) === date);
    return {
      cost: dayShifts.reduce((sum, s) => sum + shiftCostCents(s, bundle.wages), 0),
      hours: dayShifts.reduce((sum, s) => sum + shiftPaidHours(s), 0),
    };
  };

  return (
    <div className={GRID_CARD}>
      <div className={GRID_COLS}>
        {/* header */}
        <div className={`${STICKY_HEAD} sticky left-0 z-10 rounded-tl-lg border-b border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-500`}>
          {bundle.area.name}
        </div>
        {bundle.dates.map((d, i) => {
          const t = dayTotals(d);
          const wx = bundle.weather?.[d];
          const notes = bundle.dayNotes.filter((n) => n.date === d);
          const projected = bundle.lastWeek[i]?.salesCents ?? null;
          const target = bundle.location.targetLaborPct;
          const other = bundle.otherAreas?.[d] ?? { costCents: 0, hours: 0, areas: [] };
          const loc = locationDay(t.cost, other.costCents, projected, target);
          const toneClass = {
            none: "text-zinc-700",
            under: "text-emerald-700",
            near: "text-amber-700",
            over: "text-red-700",
          }[loc.tone];
          const locTitle =
            `Whole location, scheduled: ${dollars(loc.costCents)} (${bundle.area.name} ${dollars(t.cost)}` +
            (other.areas.length ? ` + ${other.areas.join(", ")} ${dollars(other.costCents)}` : "") +
            `)` +
            (projected ? ` ÷ ~${dollars(projected)} expected sales (5-week average for this weekday)` : " · no sales figure yet") +
            (target != null ? ` · target ${target}%` : " · no target set (Areas page)") +
            ` · hourly wages only`;
          return (
            <div key={d} className={`group/header relative border-b border-l border-zinc-200 last:rounded-tr-lg ${STICKY_HEAD}`}>
              <button
                onClick={() => onDayClick(d)}
                className="w-full px-2 pt-2 text-left hover:bg-zinc-50 cursor-pointer"
                title="Open day view"
                aria-label={`Open day view for ${fmtDate(d, { weekday: true })}`}
              >
                <div className="flex items-baseline gap-1 text-xs font-semibold">
                  <span className="group-hover/header:underline">{DAY_LABELS[i]}</span>
                  <span className="font-normal text-zinc-500">{fmtDate(d)}</span>
                  {wx && (
                    <span className="ml-auto text-[11px] font-normal text-zinc-500" title={`${wx.hi}°/${wx.lo}°`}>
                      {wx.emoji} {wx.hi}°
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-zinc-500" title={`${bundle.area.name} only, scheduled`}>
                  {dollars(t.cost)} · {t.hours.toFixed(1)}h
                </div>
                <div className={`flex flex-wrap items-baseline gap-x-1 ${toneClass}`} title={locTitle}>
                  <span className="whitespace-nowrap text-xs font-semibold">
                    Location{loc.pct != null && ` ${loc.pct}%`}
                  </span>
                  <span className="whitespace-nowrap text-[11px]">{dollars(loc.costCents)}</span>
                </div>
              </button>
              <div className="px-2 pb-1">
                {notes.map((n) => (
                  <div
                    key={n.id}
                    className="group/note flex items-center gap-1 truncate text-[11px] text-sky-700"
                    title={n.note}
                  >
                    <span className="truncate">{n.note}</span>
                    <button
                      className="reveal no-print -my-1 min-h-6 min-w-6 shrink-0 cursor-pointer text-zinc-500 hover:text-red-700 group-hover/note:opacity-100"
                      aria-label={`Remove note: ${n.note}`}
                      onClick={() => onDeleteNote(n.id)}
                      title="Remove note"
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <button
                  className="reveal no-print absolute right-1 top-5 min-h-6 cursor-pointer rounded bg-white px-1 text-[11px] text-zinc-500 hover:text-zinc-900 group-hover/header:opacity-100"
                  aria-label={`Add a note to ${fmtDate(d, { weekday: true })}`}
                  onClick={() => onAddNote(d)}
                >
                  + note
                </button>
              </div>
            </div>
          );
        })}

        {/* rolling 5-week actuals row: avg hours worked (Square timecards) by
            this area's tagged employees on the same weekday + avg labor %.
            Falls back to averaged scheduled numbers (marked ~). */}
        <div className={`${STICKY_NAME} border-b border-zinc-200 bg-zinc-50 px-3 py-1 text-[11px] font-medium text-zinc-600`}>
          5-week average
        </div>
        {bundle.lastWeek.map((lw) => (
          <div
            key={lw.date}
            className="border-b border-l border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] text-zinc-600"
            title={
              `Avg of ${lw.sampleCount} same-weekday${lw.sampleCount === 1 ? "" : "s"}: ${lw.hours.toFixed(1)}h ${
                lw.source === "actual"
                  ? `worked (timecards) by ${bundle.area.name}-tagged staff`
                  : `scheduled in ${bundle.area.name} — no timecard data yet`
              }` +
              (lw.salesCents != null
                ? ` · avg location labor $${(lw.costCents / 100).toFixed(0)} of $${(lw.salesCents / 100).toFixed(0)} net sales/day`
                : " · sales unavailable")
            }
          >
            {lw.source === "scheduled" && "~"}
            {lw.hours.toFixed(1)}h
            {" · "}
            <span className="hidden xl:inline">location </span>
            {lw.laborPct ?? "–"}%
          </div>
        ))}

        <RowLabel name="Open shifts" sub="unassigned" pinned />
        {bundle.dates.map((d) => (
          <Cell
            key={d}
            id={cellId(null, d)}
            shifts={shiftsByCell.get(cellId(null, d)) ?? []}
            tz={tz}
            bundle={bundle}
            selectedShiftId={selectedShiftId}
            onSelectShift={onSelectShift}
            onEditShift={onEditShift}
            onCreate={() => onCreateAt(null, d)}
            onHover={() => onHoverCell(null, d)}
            shading={null}
            externals={[]}
            addLabel={`Add an open shift on ${fmtDate(d, { weekday: true })}`}
          />
        ))}

        {/* employee rows */}
        {rows.map((emp) => {
          const weekHours = bundle.shifts
            .filter((s) => s.employeeId === emp.id)
            .reduce(
              (sum, s) =>
                sum +
                Math.max(
                  0,
                  (new Date(s.endAt).getTime() - new Date(s.startAt).getTime()) / 3_600_000 -
                    s.breakMin / 60,
                ),
              0,
            );
          return (
            <Row
              key={emp.id}
              name={emp.displayName}
              employeeId={emp.id}
              sub={`${weekHours.toFixed(1)}h${emp.maxHoursPerWeek ? ` / ${emp.maxHoursPerWeek}h` : ""}${
                !taggedIds.has(emp.id) ? " · borrowed" : ""
              }`}
              dim={!taggedIds.has(emp.id)}
            >
              {bundle.dates.map((d) => {
                const off = timeOffCovering(bundle.timeOff, emp.id, d);
                const unavail = !off && unavailableOn(bundle.availability, emp.id, d);
                const externals = bundle.externalShifts.filter(
                  (x) => x.employeeId === emp.id && x.date === d,
                );
                return (
                  <Cell
                    key={d}
                    id={cellId(emp.id, d)}
                    shifts={shiftsByCell.get(cellId(emp.id, d)) ?? []}
                    tz={tz}
                    bundle={bundle}
                    selectedShiftId={selectedShiftId}
                    onSelectShift={onSelectShift}
                    onEditShift={onEditShift}
                    onCreate={() => onCreateAt(emp.id, d)}
                    onHover={() => onHoverCell(emp.id, d)}
                    externals={externals}
                    addLabel={`Add a shift for ${emp.displayName} on ${fmtDate(d, { weekday: true })}`}
                    shading={
                      off
                        ? { kind: "timeoff", label: off.startTime ? `off ${fmtTime(off.startTime)}–${off.endTime ? fmtTime(off.endTime) : ""}` : "time off" }
                        : unavail
                          ? {
                              kind: "unavailable",
                              label: unavail.startTime
                                ? `unavailable ${fmtTime(unavail.startTime)}–${unavail.endTime ? fmtTime(unavail.endTime) : ""}`
                                : "unavailable",
                            }
                          : null
                    }
                  />
                );
              })}
            </Row>
          );
        })}
      </div>
    </div>
  );
}

function Row({
  name,
  employeeId,
  sub,
  dim,
  children,
}: {
  name: string;
  employeeId?: string;
  sub?: string;
  dim?: boolean;
  children: React.ReactNode;
}) {
  return (
    <>
      <RowLabel name={name} employeeId={employeeId} sub={sub} dim={dim} />
      {children}
    </>
  );
}

function RowLabel({
  name,
  employeeId,
  sub,
  pinned,
  dim,
}: {
  name: string;
  employeeId?: string;
  sub?: string;
  pinned?: boolean;
  dim?: boolean;
}) {
  return (
    <div
      className={`${STICKY_NAME} border-b border-zinc-100 px-3 py-2 ${pinned ? "bg-zinc-50" : "bg-white"} ${dim ? "text-zinc-500" : ""}`}
    >
      <div className="text-sm font-medium">
        {employeeId ? (
          <Link
            href={`/roster?employee=${employeeId}`}
            className="hover:text-zinc-900 hover:underline"
            title="View employee info"
          >
            {name}
          </Link>
        ) : (
          name
        )}
      </div>
      {sub && <div className="text-[11px] text-zinc-500">{sub}</div>}
    </div>
  );
}

function Cell({
  id,
  shifts,
  tz,
  bundle,
  selectedShiftId,
  onSelectShift,
  onEditShift,
  onCreate,
  onHover,
  shading,
  externals,
  addLabel,
}: {
  id: string;
  shifts: Shift[];
  tz: string;
  bundle: Bundle;
  selectedShiftId: string | null;
  onSelectShift: (s: Shift) => void;
  onEditShift: (s: Shift) => void;
  onCreate: () => void;
  onHover: () => void;
  shading: { kind: "timeoff" | "unavailable"; label: string } | null;
  externals: ExternalShift[];
  addLabel: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      onMouseEnter={onHover}
      onClick={onCreate}
      className={`group/cell relative min-h-[64px] cursor-cell space-y-1 border-b border-l border-zinc-100 p-1 pb-4 ${
        isOver ? "bg-sky-50" : shading?.kind === "timeoff" ? "bg-red-50" : shading?.kind === "unavailable" ? "bg-zinc-100" : ""
      }`}
    >
      {shading && (
        <div
          className={`pointer-events-none text-right text-[11px] leading-4 ${
            shading.kind === "timeoff" ? "text-red-700" : "text-zinc-600"
          }`}
        >
          {shading.label}
        </div>
      )}
      {/* already scheduled elsewhere — informational, not draggable (overlaps are hard-blocked server-side) */}
      {externals.map((x, i) => (
        <div
          key={`ext-${i}`}
          className="pointer-events-none rounded border border-zinc-300 bg-zinc-100 px-1.5 py-1 text-[11px] text-zinc-600"
          style={{
            backgroundImage:
              "repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(128,128,128,0.12) 4px, rgba(128,128,128,0.12) 8px)",
          }}
          title={`Already scheduled ${x.startTime}–${x.endTime} at ${x.label}${x.sameLocation ? " (this location)" : ""}`}
        >
          <span className="font-medium">@ {x.label}</span> {fmtTime(x.startTime)}–{fmtTime(x.endTime)}
        </div>
      ))}
      {shifts.map((s) => (
        <ShiftChip
          key={s.id}
          shift={s}
          tz={tz}
          jobs={bundle.jobs}
          selected={selectedShiftId === s.id}
          onClick={() => {
            onSelectShift(s);
            onEditShift(s);
          }}
        />
      ))}
      <button
        type="button"
        className="reveal no-print absolute inset-x-0 bottom-0 h-4 cursor-pointer text-center text-xs leading-4 text-zinc-500 group-hover/cell:opacity-100"
        aria-label={addLabel}
        onClick={(e) => {
          e.stopPropagation();
          onCreate();
        }}
      >
        +
      </button>
    </div>
  );
}

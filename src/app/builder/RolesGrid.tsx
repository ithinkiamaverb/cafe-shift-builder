"use client";

import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { fmtTime, localDate, localTime, type Bundle, type Shift, type SlotInstance } from "./types";
import { STAFF_VIEW_LABEL, staffView } from "@/lib/staff-view";

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Roles-view drop target id: a slot instance, with the shift it holds (if any). */
export function rolesCellId(slotId: number, date: string, shiftId: string | null): string {
  return `role:${slotId}:${date}:${shiftId ?? ""}`;
}
export function parseRolesCellId(id: string): { slotId: number; date: string; shiftId: string | null } | null {
  const m = /^role:(\d+):(\d{4}-\d{2}-\d{2}):(.*)$/.exec(id);
  if (!m) return null;
  return { slotId: Number(m[1]), date: m[2], shiftId: m[3] || null };
}

/** Opening / Mid / Closing bands by the row's earliest start time (same rule as slotRows). */
function band(startTime: string): string {
  return ["Opening", "Mid", "Closing"][startTime < "09:00" ? 0 : startTime < "12:00" ? 1 : 2];
}

/**
 * Roles view: rows are slots (Opening Register, Mid, Closing Barista…), columns
 * are days. A cell shows who fills that slot, or a Fill button. Shifts that
 * match no slot are listed in the last row.
 */
export default function RolesGrid({
  bundle,
  onFill,
  onConfirm,
  onSkip,
  onEditShift,
  onTakeOut,
}: {
  bundle: Bundle;
  onFill: (inst: SlotInstance, shift: Shift | null) => void;
  onConfirm: (inst: SlotInstance, shift: Shift) => void;
  onSkip: (inst: SlotInstance, skip: boolean) => void;
  onEditShift: (s: Shift) => void;
  onTakeOut: (s: Shift) => void;
}) {
  const tz = bundle.location.timezone;
  const roles = bundle.roles;
  const shiftById = new Map(bundle.shifts.map((s) => [s.id, s]));
  const nameOf = (id: string | null) =>
    id ? (bundle.locationEmployees.find((e) => e.id === id)?.displayName ?? "Someone not on this roster") : null;
  const jobTitle = (id: string) => bundle.jobs.find((j) => j.id === id)?.title ?? "";
  const positionColor = (id: number) => roles.positions.find((p) => p.id === id)?.color ?? "#6366f1";
  const inst = new Map<string, SlotInstance>();
  for (const i of roles.instances) inst.set(`${i.label}|${i.date}`, i);

  if (roles.rows.length === 0) {
    return (
      <div className="card p-6 text-center text-sm text-zinc-500">
        This area has no role slots yet. Set up its weekday and weekend pattern on the{" "}
        <a href="/positions" className="underline">
          Positions &amp; Slots
        </a>{" "}
        page.
      </div>
    );
  }

  const filled = (date: string) =>
    roles.instances.filter((i) => i.date === date && !i.skipped && roles.matches[i.key] && shiftById.get(roles.matches[i.key].shiftId)?.employeeId).length;
  const needed = (date: string) => roles.instances.filter((i) => i.date === date && !i.skipped).length;
  /** Paid hours scheduled that day in this area: every shift, open ones and "other shifts" included, breaks taken out. */
  const dayHours = (date: string) =>
    bundle.shifts
      .filter((s) => localDate(s.startAt, tz) === date)
      .reduce(
        (sum, s) => sum + Math.max(0, (new Date(s.endAt).getTime() - new Date(s.startAt).getTime()) / 3_600_000 - s.breakMin / 60),
        0,
      );

  let lastBand = "";
  return (
    <div className="card overflow-x-auto">
      <div className="grid min-w-[980px]" style={{ gridTemplateColumns: "11rem repeat(7, minmax(7.5rem, 1fr))" }}>
        <div className="border-b border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-500">{bundle.area.name} · roles</div>
        {bundle.dates.map((d, i) => {
          const n = needed(d);
          const f = filled(d);
          return (
            <div key={d} className="border-b border-l border-zinc-200 px-2 py-2">
              <div className="text-xs font-semibold">
                {DAY_LABELS[i]} <span className="text-zinc-400">{d.slice(5).replace("-", "/")}</span>
              </div>
              <div className={`text-[10px] ${n && f < n ? "text-amber-700" : "text-emerald-700"}`}>
                {n ? `${f} of ${n} filled` : "no slots"}
                <span className="text-zinc-500"> · {dayHours(d).toFixed(1)}h</span>
              </div>
            </div>
          );
        })}

        {roles.rows.map((row) => {
          const b = band(row.startTime);
          const header =
            b !== lastBand ? (
              <div key={`band-${b}`} className="col-span-8 border-b border-zinc-100 bg-zinc-50 px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                {b}
              </div>
            ) : null;
          lastBand = b;
          return [
            header,
            <div key={`label-${row.label}`} className="flex items-center gap-2 border-b border-zinc-100 px-3 py-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: positionColor(row.positionId) }} />
              <span className="text-sm font-medium">{row.label}</span>
            </div>,
            ...bundle.dates.map((d) => {
              const i = inst.get(`${row.label}|${d}`);
              if (!i) {
                return <div key={`${row.label}|${d}`} className="border-b border-l border-zinc-100 bg-zinc-50/60 p-1 text-center text-xs text-zinc-300">—</div>;
              }
              const m = roles.matches[i.key];
              const shift = m ? shiftById.get(m.shiftId) : undefined;
              return (
                <RoleCell key={i.key} dropId={rolesCellId(i.slotId, d, shift?.id ?? null)} droppable={!i.skipped}>
                  {i.skipped && !shift ? (
                    <div className="flex items-center justify-between rounded px-2 py-1 text-xs text-zinc-400">
                      not needed
                      <button className="text-[10px] underline cursor-pointer" onClick={() => onSkip(i, false)}>
                        undo
                      </button>
                    </div>
                  ) : shift ? (
                    <SlotChip
                      shift={shift}
                      inst={i}
                      inferred={m!.kind === "inferred"}
                      name={nameOf(shift.employeeId)}
                      job={jobTitle(shift.squareJobId)}
                      tz={tz}
                      onEdit={() => onEditShift(shift)}
                      onChange={() => onFill(i, shift)}
                      onConfirm={() => onConfirm(i, shift)}
                      onTakeOut={() => onTakeOut(shift)}
                    />
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        className="flex-1 rounded border border-dashed border-amber-300 bg-amber-50 px-2 py-1 text-left text-xs text-amber-800 hover:bg-amber-100 cursor-pointer"
                        onClick={() => onFill(i, null)}
                        title={`${fmtTime(i.startTime)}–${fmtTime(i.endTime)}`}
                      >
                        + Fill
                      </button>
                      <button
                        className="hidden text-[10px] text-zinc-400 hover:text-zinc-700 group-hover:inline cursor-pointer"
                        onClick={() => onSkip(i, true)}
                        title="Not needed this day"
                      >
                        skip
                      </button>
                    </div>
                  )}
                </RoleCell>
              );
            }),
          ];
        })}

        <div className="border-b border-zinc-100 px-3 py-2 text-sm font-medium text-zinc-500">
          Other shifts
          <div className="text-[10px] font-normal">no matching slot</div>
        </div>
        {bundle.dates.map((d) => {
          const others = roles.otherShiftIds
            .map((id) => shiftById.get(id))
            .filter((s): s is Shift => !!s && localDate(s.startAt, tz) === d);
          return (
            <div key={`other-${d}`} className="space-y-1 border-b border-l border-zinc-100 p-1">
              {others.map((s) => (
                <button
                  key={s.id}
                  className="block w-full truncate rounded border border-zinc-200 px-2 py-1 text-left text-[11px] hover:bg-zinc-50 cursor-pointer"
                  onClick={() => onEditShift(s)}
                  title={s.note ?? undefined}
                >
                  <span className="font-medium">{nameOf(s.employeeId) ?? "Open"}</span>{" "}
                  <span className="text-zinc-500">
                    {fmtTime(localTime(s.startAt, tz))}–{fmtTime(localTime(s.endAt, tz))} · {jobTitle(s.squareJobId)}
                  </span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A role-slot cell: a drop target for drag-and-drop (swap or move into it). */
function RoleCell({ dropId, droppable, children }: { dropId: string; droppable: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: dropId, disabled: !droppable });
  return (
    <div ref={setNodeRef} className={`group border-b border-l border-zinc-100 p-1 ${isOver ? "bg-sky-50" : ""}`}>
      {children}
    </div>
  );
}

function SlotChip({
  shift,
  inst,
  inferred,
  name,
  job,
  tz,
  onEdit,
  onChange,
  onConfirm,
  onTakeOut,
}: {
  shift: Shift;
  inst: SlotInstance;
  inferred: boolean;
  name: string | null;
  job: string;
  tz: string;
  onEdit: () => void;
  onChange: () => void;
  onConfirm: () => void;
  onTakeOut: () => void;
}) {
  const start = localTime(shift.startAt, tz);
  const end = localTime(shift.endAt, tz);
  const adjusted = start !== inst.startTime || end !== inst.endTime;
  const red = shift.warnings.some((w) => w.severity === "red");
  const warn = !red && shift.warnings.length > 0;
  const open = !shift.employeeId;
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: shift.id });
  // Keep the action buttons clickable: a press on one must not start a drag.
  const noDrag = { onPointerDown: (e: ReactPointerEvent) => e.stopPropagation() };
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      style={{ transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined }}
      className={`cursor-grab rounded px-2 py-1 text-xs ${isDragging ? "z-50 opacity-70 shadow" : ""} ${
        open
          ? "border border-dashed border-amber-300 bg-amber-50 text-amber-800"
          : `border ${inferred ? "border-dashed border-sky-300" : "border-zinc-200"} bg-white`
      }`}
      title={[...shift.warnings.map((w) => w.message), inferred ? "Matched by time — confirm to link it to this slot" : "Drag onto another person to swap, or onto an empty slot to move"].filter(Boolean).join("\n")}
    >
      <div className="flex items-center gap-1">
        <button className="truncate text-left font-medium hover:underline cursor-pointer" {...noDrag} onClick={onEdit}>
          {open ? "Open — unassigned" : name}
        </button>
        {red && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" />}
        {warn && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />}
        {STAFF_VIEW_LABEL[staffView(shift)] && (
          <span className="ml-auto shrink-0 text-[9px] text-zinc-500" title={STAFF_VIEW_LABEL[staffView(shift)]!.title}>
            {STAFF_VIEW_LABEL[staffView(shift)]!.word}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1 text-[10px] text-zinc-500">
        <span className="truncate">
          {adjusted ? `${fmtTime(start)}–${fmtTime(end)} · ` : ""}
          {job}
        </span>
        <span className="ml-auto flex gap-1.5" {...noDrag}>
          {inferred && !open && (
            <button className="text-sky-700 hover:underline cursor-pointer" onClick={onConfirm} title="Link this shift to the slot">
              ✓ confirm
            </button>
          )}
          <button className="text-zinc-500 hover:underline cursor-pointer" onClick={onChange}>
            {open ? "fill" : "change"}
          </button>
          {!inferred && (
            <button
              className="text-zinc-400 hover:text-zinc-700 hover:underline cursor-pointer"
              onClick={onTakeOut}
              title="Take this shift out of the slot. Nothing changes in Square; the shift keeps its times."
            >
              take out
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

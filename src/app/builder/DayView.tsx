"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { api } from "../ui/api";
import { fmtTime, localTime, type Bundle, type ExternalShift, type Shift } from "./types";
import WarningMark from "../ui/WarningMark";
import { plainDates } from "../ui/dates";
import { STAFF_VIEW_LABEL, staffView } from "@/lib/staff-view";
import {
  dayRows,
  fromMin,
  headcount,
  hourTicks,
  pct,
  roleLabels,
  toMin,
  windowFor,
  type DayWindow,
} from "./timeline";

const NAME_W = "w-44";
// A drag that ends over an empty lane also fires a click there; ignore that click.
let lastDragEnd = 0;

export default function DayView({
  bundle,
  date,
  showAll,
  onEditShift,
  onCreateAt,
  onChanged,
}: {
  bundle: Bundle;
  date: string;
  showAll: boolean;
  onEditShift: (s: Shift) => void;
  onCreateAt: (employeeId: string | null, date: string, startTime?: string) => void;
  onChanged: () => Promise<void>;
}) {
  const tz = bundle.location.timezone;
  const rows = dayRows(bundle, date);
  const win = windowFor(rows, tz);
  const roles = roleLabels(bundle);
  const externals = bundle.externalShifts.filter((x) => x.date === date);
  const scheduled = new Set(rows.map((r) => r.employeeId));
  const pool = showAll ? bundle.locationEmployees : bundle.employees;
  const idle = pool.filter((e) => !scheduled.has(e.id));
  const counts = headcount(rows, win, tz);
  const peak = Math.max(1, ...counts.map((c) => c.count));

  return (
    <div className="card overflow-x-auto">
      <div className="min-w-[900px]">
        {/* hour scale */}
        <div className="flex border-b border-zinc-200">
          <div className={`${NAME_W} shrink-0 px-3 py-2 text-xs font-medium text-zinc-500`}>
            {rows.filter((r) => r.employeeId).length} scheduled
          </div>
          <div className="relative h-8 flex-1">
            {hourTicks(win).map((m) => (
              <span
                key={m}
                className="absolute top-2 -translate-x-1/2 text-[11px] text-zinc-500"
                style={{ left: `${pct(m, win)}%` }}
              >
                {m < win.endMin && fmtTime(fromMin(m))}
              </span>
            ))}
          </div>
        </div>

        {rows.map((r) => (
          <Lane
            key={r.employeeId ?? "open"}
            employeeId={r.employeeId}
            name={r.name}
            shifts={r.shifts}
            externals={externals.filter((x) => x.employeeId === r.employeeId)}
            win={win}
            {...{ bundle, date, tz, roles, onEditShift, onCreateAt, onChanged }}
          />
        ))}
        {!rows.some((r) => r.employeeId === null) && (
          <Lane
            employeeId={null}
            name="Open shift"
            shifts={[]}
            externals={[]}
            win={win}
            muted
            {...{ bundle, date, tz, roles, onEditShift, onCreateAt, onChanged }}
          />
        )}

        {/* people on the floor per half hour */}
        <div className="flex border-b border-zinc-200 bg-zinc-50">
          <div className={`${NAME_W} shrink-0 px-3 py-1.5 text-xs text-zinc-500`}>On shift</div>
          <div className="relative flex h-9 flex-1 items-end">
            {counts.map((c) => (
              <div key={c.min} className="flex h-full flex-1 flex-col items-center justify-end" title={`${fmtTime(fromMin(c.min))}: ${c.count}`}>
                <span className="text-[11px] text-zinc-500">{c.count || ""}</span>
                <div className="w-3/4 rounded-t bg-zinc-300" style={{ height: `${(c.count / peak) * 18}px` }} />
              </div>
            ))}
          </div>
        </div>

        {idle.length > 0 && (
          <>
            <div className="border-b border-zinc-100 px-3 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              Not scheduled — click a lane to add a shift
            </div>
            {idle.map((e) => (
              <Lane
                key={e.id}
                employeeId={e.id}
                name={e.displayName}
                shifts={[]}
                externals={externals.filter((x) => x.employeeId === e.id)}
                win={win}
                muted
                {...{ bundle, date, tz, roles, onEditShift, onCreateAt, onChanged }}
              />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function Lane({
  employeeId,
  name,
  shifts,
  externals,
  win,
  muted,
  bundle,
  date,
  tz,
  roles,
  onEditShift,
  onCreateAt,
  onChanged,
}: {
  employeeId: string | null;
  name: string;
  shifts: Shift[];
  externals: ExternalShift[];
  win: DayWindow;
  muted?: boolean;
  bundle: Bundle;
  date: string;
  tz: string;
  roles: Map<string, string>;
  onEditShift: (s: Shift) => void;
  onCreateAt: (employeeId: string | null, date: string, startTime?: string) => void;
  onChanged: () => Promise<void>;
}) {
  const laneRef = useRef<HTMLDivElement>(null);
  const minPerPx = () => (win.endMin - win.startMin) / (laneRef.current?.getBoundingClientRect().width || 1);

  return (
    <div className={`flex border-b border-zinc-100 ${muted ? "text-zinc-500" : ""}`}>
      <div className={`${NAME_W} shrink-0 truncate px-3 py-2 text-sm ${employeeId ? "font-medium" : "italic text-zinc-500"}`}>
        {employeeId ? (
          <Link href={`/roster?employee=${employeeId}`} className="hover:underline" title="View employee info">
            {name}
          </Link>
        ) : (
          name
        )}
      </div>
      <div
        ref={laneRef}
        className="relative min-h-10 flex-1 cursor-cell"
        style={{
          backgroundImage: `repeating-linear-gradient(to right, var(--color-zinc-100) 0, var(--color-zinc-100) 1px, transparent 1px, transparent ${100 / ((win.endMin - win.startMin) / 60)}%)`,
        }}
        onClick={(e) => {
          if (Date.now() - lastDragEnd < 300) return;
          const rect = laneRef.current!.getBoundingClientRect();
          const m = win.startMin + (e.clientX - rect.left) * minPerPx();
          onCreateAt(employeeId, date, fromMin(Math.floor(m / 15) * 15));
        }}
      >
        {externals.map((x, i) => (
          <div
            key={`ext-${i}`}
            className="pointer-events-none absolute bottom-1 top-1 overflow-hidden rounded border border-zinc-300 bg-zinc-100 px-1.5 text-[11px] leading-8 text-zinc-600"
            style={{
              left: `${pct(toMin(x.startTime), win)}%`,
              width: `${pct(toMin(x.endTime, true), win) - pct(toMin(x.startTime), win)}%`,
              backgroundImage:
                "repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(128,128,128,0.12) 4px, rgba(128,128,128,0.12) 8px)",
            }}
          >
            @ {x.label} {fmtTime(x.startTime)}–{fmtTime(x.endTime)}
          </div>
        ))}
        {shifts.map((s) => (
          <Bar
            key={s.id}
            shift={s}
            role={roles.get(s.id)}
            {...{ bundle, tz, win, minPerPx, onChanged }}
            onEdit={() => onEditShift(s)}
          />
        ))}
      </div>
    </div>
  );
}

type Drag = { mode: "move" | "start" | "end"; x0: number; moved: boolean };

function Bar({
  shift,
  role,
  bundle,
  tz,
  win,
  minPerPx,
  onEdit,
  onChanged,
}: {
  shift: Shift;
  role?: string;
  bundle: Bundle;
  tz: string;
  win: DayWindow;
  minPerPx: () => number;
  onEdit: () => void;
  onChanged: () => Promise<void>;
}) {
  const start0 = toMin(localTime(shift.startAt, tz));
  const end0 = toMin(localTime(shift.endAt, tz), true);
  const [live, setLive] = useState<{ start: number; end: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const job = bundle.jobs.find((j) => j.id === shift.squareJobId);
  const red = shift.warnings.some((w) => w.severity === "red");
  const start = live?.start ?? start0;
  const end = live?.end ?? end0;

  function begin(mode: Drag["mode"], e: React.MouseEvent) {
    e.stopPropagation();
    e.preventDefault();
    drag.current = { mode, x0: e.clientX, moved: false };
    let next = { start: start0, end: end0 };

    function onMove(ev: MouseEvent) {
      const d = drag.current!;
      const dx = ev.clientX - d.x0;
      if (Math.abs(dx) > 4) d.moved = true;
      if (!d.moved) return;
      const delta = Math.round((dx * minPerPx()) / 15) * 15;
      if (d.mode === "move") {
        const len = end0 - start0;
        const s = Math.max(0, Math.min(24 * 60 - len, start0 + delta));
        next = { start: s, end: s + len };
      } else if (d.mode === "start") {
        next = { start: Math.max(0, Math.min(end0 - 30, start0 + delta)), end: end0 };
      } else {
        next = { start: start0, end: Math.min(24 * 60, Math.max(start0 + 30, end0 + delta)) };
      }
      setLive(next);
    }
    async function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const d = drag.current!;
      drag.current = null;
      if (d.moved) lastDragEnd = Date.now();
      if (!d.moved) {
        setLive(null);
        if (d.mode === "move") onEdit();
        return;
      }
      if (next.start === start0 && next.end === end0) {
        setLive(null);
        return;
      }
      try {
        await api(`/api/shifts/${shift.id}`, {
          method: "PATCH",
          json: {
            startTime: fromMin(next.start),
            endTime: next.end >= 24 * 60 ? "23:59" : fromMin(next.end),
          },
        });
      } catch (err) {
        alert(err instanceof Error ? err.message : "Change failed");
      }
      await onChanged();
      setLive(null);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  const label = [role, job?.title].filter(Boolean).join(" · ");
  return (
    <div
      className={`absolute bottom-1 top-1 flex cursor-grab items-center overflow-hidden rounded border-l-4 bg-white text-[11px] shadow-sm hover:shadow active:cursor-grabbing ${
        shift.status === "published" ? "border border-solid border-zinc-300" : "border border-dashed border-zinc-400"
      } ${red ? "bg-red-50" : shift.warnings.length > 0 ? "bg-amber-50" : ""}`}
      style={{
        left: `${pct(start, win)}%`,
        width: `${pct(end, win) - pct(start, win)}%`,
        borderLeftColor: job?.color ?? "#6366f1",
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        onEdit();
      }}
      title={shift.warnings.map((w) => plainDates(w.message)).join("\n") || undefined}
      onMouseDown={(e) => begin("move", e)}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="absolute inset-y-0 left-0 w-2 cursor-ew-resize hover:bg-zinc-200/70" onMouseDown={(e) => begin("start", e)} title="Drag to change start time" />
      <div className="min-w-0 truncate px-2">
        <span className="font-medium">
          {fmtTime(fromMin(start))}–{fmtTime(fromMin(end % (24 * 60)))}
        </span>
        {label && <span className="ml-1.5 text-zinc-600">{label}</span>}
        {shift.breakMin > 0 && <span className="ml-1.5 text-zinc-600">({shift.breakMin}m break)</span>}
        {shift.warnings.length > 0 && <WarningMark severity={red ? "red" : "warn"} className="ml-1.5" />}
        {STAFF_VIEW_LABEL[staffView(shift)] && (
          <span className="ml-1.5 rounded bg-zinc-100 px-1 text-[11px] text-zinc-700" title={STAFF_VIEW_LABEL[staffView(shift)]!.title}>
            {STAFF_VIEW_LABEL[staffView(shift)]!.word}
          </span>
        )}
      </div>
      <div className="absolute inset-y-0 right-0 w-2 cursor-ew-resize hover:bg-zinc-200/70" onMouseDown={(e) => begin("end", e)} title="Drag to change end time" />
    </div>
  );
}

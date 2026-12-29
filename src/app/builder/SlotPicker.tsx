"use client";

import { useEffect, useState } from "react";
import { api } from "../ui/api";
import Dialog from "../ui/Dialog";
import WarningMark from "../ui/WarningMark";
import { plainDates } from "../ui/dates";
import { fmtTime, type Shift, type SlotInstance } from "./types";

interface Candidate {
  employeeId: string;
  name: string;
  weekHours: number;
  preferredHours: number | null;
  warnings: Array<{ type: string; severity: "warn" | "red"; message: string }>;
  blocked: boolean;
}

/** Ranked people for one slot: only those with the position skill; blocked people last, greyed. */
export default function SlotPicker({
  scheduleId,
  inst,
  current,
  onPick,
  onClose,
  otherShifts = [],
  onUseShift,
  currentInferred = false,
}: {
  scheduleId: number;
  inst: SlotInstance;
  current: Shift | null;
  onPick: (employeeId: string | null) => Promise<void>;
  onClose: () => void;
  /** This day's shifts that match no slot ("Other shifts"), offered as-is. */
  otherShifts?: Array<{ shift: Shift; name: string; time: string; job: string }>;
  onUseShift?: (shift: Shift) => Promise<void>;
  /** The slot holds only a time-based guess; a linked shift may replace it. */
  currentInferred?: boolean;
}) {
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ candidates: Candidate[] }>(
      `/api/slots/candidates?scheduleId=${scheduleId}&slotId=${inst.slotId}&date=${inst.date}`,
    )
      .then((r) => setCandidates(r.candidates))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [scheduleId, inst.slotId, inst.date]);

  async function useShift(shift: Shift) {
    if (!onUseShift) return;
    setBusy(true);
    setError(null);
    try {
      await onUseShift(shift);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not use that shift");
    } finally {
      setBusy(false);
    }
  }

  async function pick(id: string | null) {
    setBusy(true);
    setError(null);
    try {
      await onPick(id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not fill the slot");
    } finally {
      setBusy(false);
    }
  }

  const day = new Date(`${inst.date}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  return (
    <Dialog
      title={
        <>
          {inst.label}
          <span className="block text-xs font-normal text-zinc-500">
            {day} · {fmtTime(inst.startTime)}–{fmtTime(inst.endTime)}
          </span>
        </>
      }
      onClose={onClose}
      busy={busy}
    >
      <div>
        {error && <div className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-sm text-red-800" role="alert">{plainDates(error)}</div>}
        {(!current || currentInferred) && otherShifts.length > 0 && onUseShift && (
          <div className="mb-3">
            <div className="mb-1 text-xs font-semibold text-zinc-500">Use a shift already on this day</div>
            <div className="space-y-1">
              {otherShifts.map((o) => (
                <button
                  key={o.shift.id}
                  disabled={busy}
                  onClick={() => useShift(o.shift)}
                  className="block w-full rounded border border-sky-200 bg-sky-50/50 px-3 py-2 text-left text-sm hover:bg-sky-50 cursor-pointer"
                  title="Moves this shift into the slot. Its times, person and pay job stay the same."
                >
                  <span className="font-medium">{o.name}</span>{" "}
                  <span className="text-xs text-zinc-500">
                    {o.time} · {o.job}
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-1 text-[11px] text-zinc-500">
              Keeps the shift's own times.{" "}
              {current ? "The guessed shift moves out of this slot; nothing changes for it in Square." : "Or pick someone below to add a new shift."}
            </div>
          </div>
        )}
        {candidates === null && !error && <div className="py-4 text-sm text-zinc-500">Finding people…</div>}
        {candidates && candidates.length === 0 && (
          <div className="py-3 text-sm text-zinc-500">
            Nobody has this position yet. Tick it for people on the{" "}
            <a className="underline" href="/roster">
              Roster
            </a>
            .
          </div>
        )}
        <div className="max-h-80 space-y-1 overflow-y-auto">
          {candidates?.map((c) => (
            <button
              key={c.employeeId}
              disabled={busy}
              onClick={() => pick(c.employeeId)}
              className={`block w-full rounded border px-3 py-2 text-left hover:bg-zinc-50 cursor-pointer ${
                c.blocked ? "border-zinc-100 bg-zinc-50 text-zinc-600" : "border-zinc-200"
              } ${current?.employeeId === c.employeeId ? "ring-2 ring-sky-400" : ""}`}
              title={c.warnings.map((w) => plainDates(w.message)).join("\n") || "No conflicts"}
            >
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">{c.name}</span>
                <span className="ml-auto text-xs tabular-nums text-zinc-600">
                  {c.weekHours.toFixed(1)}h{c.preferredHours != null ? ` / ${c.preferredHours} preferred` : ""}
                </span>
              </div>
              {c.warnings.length > 0 && (
                <div className="mt-0.5 space-y-0.5">
                  {c.warnings.slice(0, 2).map((w) => (
                    <div key={w.message} className={`text-xs ${w.severity === "red" ? "text-red-700" : "text-amber-700"}`}>
                      <WarningMark severity={w.severity} className="mr-1" />
                      {plainDates(w.message)}
                    </div>
                  ))}
                </div>
              )}
            </button>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          {current?.employeeId && (
            <button className="btn-secondary" disabled={busy} onClick={() => pick(null)}>
              Make it open
            </button>
          )}
          {!current && (
            <button className="btn-secondary" disabled={busy} onClick={() => pick(null)}>
              Add as open shift
            </button>
          )}
          <button className="btn-secondary ml-auto" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
}

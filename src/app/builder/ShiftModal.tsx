"use client";

import { useEffect, useState } from "react";
import { api } from "../ui/api";
import { localDate, localTime, type Bundle, type Shift } from "./types";
import { shiftLengthWarning } from "@/lib/guardrails/engine";
import { shiftSpan } from "@/lib/time";

export type ModalState =
  | { mode: "create"; employeeId: string | null; date: string; startTime?: string }
  | { mode: "edit"; shift: Shift };

export default function ShiftModal({
  state,
  bundle,
  onClose,
  onSaved,
}: {
  state: ModalState;
  bundle: Bundle;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const tz = bundle.location.timezone;
  const editing = state.mode === "edit" ? state.shift : null;

  const [employeeIds, setEmployeeIds] = useState<Array<string | null>>(
    editing ? [editing.employeeId] : [state.mode === "create" ? state.employeeId : null],
  );
  const [date, setDate] = useState(
    editing ? localDate(editing.startAt, tz) : state.mode === "create" ? state.date : "",
  );
  // A click on the day timeline passes the clicked time; the default length stays 6 h.
  const clicked = state.mode === "create" ? state.startTime : undefined;
  const [startTime, setStartTime] = useState(editing ? localTime(editing.startAt, tz) : clicked ?? "08:00");
  const [endTime, setEndTime] = useState(
    editing ? localTime(editing.endAt, tz) : clicked ? plusHours(clicked, 6) : "14:00",
  );
  const [breakMin, setBreakMin] = useState(editing ? String(editing.breakMin) : "0");
  const [jobId, setJobId] = useState(
    editing?.squareJobId ?? bundle.area.defaultSquareJobId ?? bundle.jobs[0]?.id ?? "",
  );
  const [note, setNote] = useState(editing?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lengthWarning =
    date && /^\d\d:\d\d$/.test(startTime) && /^\d\d:\d\d$/.test(endTime)
      ? shiftLengthWarning(shiftSpan(date, startTime, endTime, tz), tz)
      : null;

  const candidates = bundle.locationEmployees;
  const taggedIds = new Set(bundle.employees.map((e) => e.id));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await api(`/api/shifts/${editing.id}`, {
          method: "PATCH",
          json: {
            employeeId: employeeIds[0],
            squareJobId: jobId,
            date,
            startTime,
            endTime,
            breakMin: Number(breakMin) || 0,
            note: note || null,
          },
        });
      } else {
        await api("/api/shifts", {
          method: "POST",
          json: {
            scheduleId: bundle.schedule.id,
            employeeIds,
            squareJobId: jobId,
            date,
            startTime,
            endTime,
            breakMin: Number(breakMin) || 0,
            note: note || undefined,
          },
        });
      }
      await onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing) return;
    setBusy(true);
    try {
      await api(`/api/shifts/${editing.id}`, { method: "DELETE" });
      await onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
      setBusy(false);
    }
  }

  async function useSquare() {
    if (!editing) return;
    setBusy(true);
    try {
      await api(`/api/shifts/${editing.id}/use-square`, { method: "POST" });
      await onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read Square's version");
      setBusy(false);
    }
  }

  async function duplicate() {
    if (!editing) return;
    setBusy(true);
    try {
      await api("/api/shifts", {
        method: "POST",
        json: {
          scheduleId: bundle.schedule.id,
          employeeIds: [editing.employeeId],
          squareJobId: editing.squareJobId,
          date,
          startTime,
          endTime,
          breakMin: editing.breakMin,
          note: editing.note ?? undefined,
        },
      });
      await onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Duplicate failed");
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onClick={onClose}
    >
      <div className="card w-full max-w-md space-y-4 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">{editing ? "Edit shift" : "New shift"}</h2>
          {editing && editing.warnings.some((w) => w.type !== "shift_length") && (
            <div className="text-xs">
              {editing.warnings.filter((w) => w.type !== "shift_length").map((w, i) => (
                <div key={i} className={w.severity === "red" ? "text-red-600" : "text-amber-600"}>
                  {w.severity === "red" ? "🔴" : "⚠️"} {w.message}
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <label className="label">{editing ? "Assignee" : "Assignees (multi-assign creates one shift each)"}</label>
          <div className="max-h-44 space-y-0.5 overflow-y-auto rounded-md border border-zinc-200 p-2">
            <label className="flex items-center gap-2 text-sm">
              <input
                type={editing ? "radio" : "checkbox"}
                checked={employeeIds.includes(null)}
                onChange={(e) =>
                  editing
                    ? setEmployeeIds([null])
                    : setEmployeeIds((prev) =>
                        e.target.checked ? [...prev, null] : prev.filter((x) => x !== null),
                      )
                }
              />
              <span className="italic text-zinc-500">Open shift (unassigned)</span>
            </label>
            {candidates.map((emp) => (
              <label key={emp.id} className="flex items-center gap-2 text-sm">
                <input
                  type={editing ? "radio" : "checkbox"}
                  checked={employeeIds.includes(emp.id)}
                  onChange={(e) =>
                    editing
                      ? setEmployeeIds([emp.id])
                      : setEmployeeIds((prev) =>
                          e.target.checked ? [...prev.filter((x) => x !== null || prev.length > 1), emp.id] : prev.filter((x) => x !== emp.id),
                        )
                  }
                />
                {emp.displayName}
                {!taggedIds.has(emp.id) && (
                  <span className="text-[10px] text-zinc-400">(not tagged to {bundle.area.name})</span>
                )}
              </label>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Date</label>
            <input type="date" className="input w-full" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className="label">Role / job</label>
            <select className="input w-full" value={jobId} onChange={(e) => setJobId(e.target.value)}>
              {bundle.jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Start</label>
            <input type="time" className="input w-full" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </div>
          <div>
            <label className="label">End</label>
            <input type="time" className="input w-full" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </div>
          <div>
            <label className="label">Unpaid break (min)</label>
            <input type="number" min={0} step={5} className="input w-full" value={breakMin} onChange={(e) => setBreakMin(e.target.value)} />
          </div>
          <div>
            <label className="label">Note (visible in Square)</label>
            <input className="input w-full" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>

        {lengthWarning && (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            🔴 {lengthWarning.message}
          </p>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        {editing && <ShiftHistory shiftId={editing.id} />}

        <div className="flex items-center gap-2">
          {editing && (
            <>
              <button className="btn-danger" onClick={remove} disabled={busy}>
                Delete
              </button>
              <button className="btn-secondary" onClick={duplicate} disabled={busy} title="Copy this shift to the same cell">
                Duplicate
              </button>
              {editing.squareShiftId && editing.status !== "published" && (
                <button
                  className="btn-secondary"
                  onClick={useSquare}
                  disabled={busy}
                  title="Throw away this shift's unpublished change here and copy what Square has now"
                >
                  Use Square&apos;s version
                </button>
              )}
            </>
          )}
          <div className="ml-auto flex gap-2">
            <button className="btn-secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              className="btn-primary"
              onClick={save}
              disabled={busy || !date || !jobId || employeeIds.length === 0}
            >
              {busy ? "Saving…" : editing ? "Save" : `Create${employeeIds.length > 1 ? ` ×${employeeIds.length}` : ""}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ShiftHistory({ shiftId }: { shiftId: string }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Array<{ at: string; actor: string | null; text: string }> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open || entries) return;
    api<{ entries: Array<{ at: string; actor: string | null; text: string }> }>(`/api/shifts/${shiftId}/history`)
      .then((r) => setEntries(r.entries))
      .catch(() => setFailed(true));
  }, [open, entries, shiftId]);
  return (
    <div className="text-xs">
      <button type="button" className="text-zinc-500 underline" onClick={() => setOpen(!open)}>
        {open ? "Hide history" : "Who changed this shift?"}
      </button>
      {open && (
        <div className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-md border border-zinc-200 bg-zinc-50 p-2">
          {failed && <div className="text-red-700">Could not load the history.</div>}
          {!failed && !entries && <div className="text-zinc-400">Loading…</div>}
          {entries?.length === 0 && <div className="text-zinc-500">No changes recorded. History starts 2026-11-17; this shift has not changed since.</div>}
          {entries?.map((e, i) => (
            <div key={i}>
              <span className="text-zinc-500">
                {new Date(e.at).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })} ·{" "}
                <span className="font-medium text-zinc-700">{e.actor ?? "not recorded (changed outside the app's screens)"}</span>
              </span>
              <div>{e.text}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function plusHours(t: string, h: number): string {
  const [hh, mm] = t.split(":").map(Number);
  const m = Math.min(23 * 60 + 59, hh * 60 + mm + h * 60);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

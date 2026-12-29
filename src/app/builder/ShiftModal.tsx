"use client";

import { useEffect, useState } from "react";
import { api } from "../ui/api";
import Dialog from "../ui/Dialog";
import WarningMark from "../ui/WarningMark";
import { plainDates } from "../ui/dates";
import { fmtTime, localDate, localTime, timeOffCovering, unavailableOn, type Bundle, type Shift } from "./types";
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

  const canSave = !busy && !!date && !!jobId && employeeIds.length > 0;
  const otherWarnings = (editing?.warnings ?? []).filter((w) => w.type !== "shift_length");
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
    <Dialog title={editing ? "Edit shift" : "New shift"} onClose={onClose} busy={busy}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) void save();
        }}
      >
        {editing && otherWarnings.length > 0 && (
          <ul
            className={`space-y-1 rounded-md border px-3 py-2 text-sm ${
              otherWarnings.some((w) => w.severity === "red")
                ? "border-red-200 bg-red-50 text-red-800"
                : "border-amber-200 bg-amber-50 text-amber-900"
            }`}
          >
            {otherWarnings.map((w, i) => (
              <li key={i} className="flex items-start gap-2">
                <WarningMark severity={w.severity} className="mt-0.5" />
                {plainDates(w.message)}
              </li>
            ))}
          </ul>
        )}

        <fieldset>
          <legend className="label">{editing ? "Who" : "Who (pick several to make one shift each)"}</legend>
          <div className="max-h-44 space-y-0.5 overflow-y-auto rounded-md border border-zinc-200 p-2">
            <label className="flex min-h-6 items-center gap-2 text-sm">
              <input
                type={editing ? "radio" : "checkbox"}
                name="assignee"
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
            {candidates.map((emp) => {
              const off = date ? timeOffCovering(bundle.timeOff, emp.id, date) : undefined;
              const out = !off && date ? unavailableOn(bundle.availability, emp.id, date) : undefined;
              const why = off ? "time off" : out ? "unavailable" : null;
              const from = off?.startTime ?? out?.startTime;
              const to = off?.endTime ?? out?.endTime;
              return (
              <label key={emp.id} className="flex min-h-6 items-center gap-2 text-sm">
                <input
                  type={editing ? "radio" : "checkbox"}
                name="assignee"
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
                  <span className="text-[11px] text-zinc-500">(not tagged to {bundle.area.name})</span>
                )}
                {why && (
                  <span className={`ml-auto text-[11px] ${off ? "text-red-700" : "text-zinc-600"}`}>
                    {why}
                    {from && to && ` ${fmtTime(from)}–${fmtTime(to)}`}
                  </span>
                )}
              </label>
              );
            })}
          </div>
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">Date</span>
            <input type="date" className="input w-full" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">Role / job</span>
            <select className="input w-full" value={jobId} onChange={(e) => setJobId(e.target.value)}>
              {bundle.jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Start</span>
            <input type="time" className="input w-full" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">End</span>
            <input type="time" className="input w-full" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">Unpaid break (min)</span>
            <input type="number" min={0} step={5} className="input w-full" value={breakMin} onChange={(e) => setBreakMin(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">Note (visible in Square)</span>
            <input className="input w-full" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>

        {lengthWarning && (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            <WarningMark severity="red" className="mr-1.5" />
            {plainDates(lengthWarning.message)}
          </p>
        )}

        {error && (
          <p className="text-sm text-red-700" role="alert">
            {plainDates(error)}
          </p>
        )}

        {editing && <ShiftHistory shiftId={editing.id} />}

        <div className="flex flex-wrap items-center gap-2">
          {editing && (
            <>
              <button type="button" className="btn-danger" onClick={remove} disabled={busy}>
                Delete
              </button>
              <button type="button" className="btn-secondary" onClick={duplicate} disabled={busy} title="Copy this shift to the same cell">
                Duplicate
              </button>
              {editing.squareShiftId && editing.status !== "published" && (
                <button
                  type="button"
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
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={!canSave}
            >
              {busy ? "Saving…" : editing ? "Save" : `Create${employeeIds.length > 1 ? ` ×${employeeIds.length}` : ""}`}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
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
      <button type="button" className="min-h-6 cursor-pointer text-zinc-600 underline" onClick={() => setOpen(!open)}>
        {open ? "Hide history" : "Who changed this shift?"}
      </button>
      {open && (
        <div className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-md border border-zinc-200 bg-zinc-50 p-2">
          {failed && <div className="text-red-700">Could not load the history.</div>}
          {!failed && !entries && <div className="text-zinc-500">Loading…</div>}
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

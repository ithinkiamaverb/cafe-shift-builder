"use client";

import { useState } from "react";
import { api } from "../ui/api";
import Dialog from "../ui/Dialog";
import WarningMark from "../ui/WarningMark";
import { fmtDate, plainDates } from "../ui/dates";
import { fmtTime, localDate, localTime, type Bundle, type Overwrite } from "./types";
import { groupWarnings } from "@/lib/guardrails/engine";
import { isBeingSent } from "@/lib/publish-scope";

interface PublishResponse {
  result: {
    created: number;
    updated: number;
    deleted: number;
    recreated?: number;
    publishedBatches: number;
    shiftCount: number;
    attempted?: number;
    failed?: number;
    errors: string[];
  };
}

export default function PublishDialog({
  bundle,
  overwrites = [],
  overwritesNote = null,
  onClose,
  onPublished,
}: {
  bundle: Bundle;
  /** shifts this publish will replace or remove of what staff see now */
  overwrites?: Overwrite[];
  overwritesNote?: string | null;
  onClose: () => void;
  onPublished: () => Promise<void>;
}) {
  const [audience, setAudience] = useState<"ALL" | "AFFECTED" | "NONE">("AFFECTED");
  const [rangeStart, setRangeStart] = useState(bundle.dates[0]);
  const [rangeEnd, setRangeEnd] = useState(bundle.dates[6]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PublishResponse["result"] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sending = bundle.shifts.filter((s) => isBeingSent(s, rangeStart, rangeEnd));
  // The send range is cut on UTC days, so an evening shift on the last day can fall outside it.
  // Say so here instead of leaving it unsent without a word.
  const tz = bundle.location.timezone;
  const leftOut = bundle.shifts.filter((s) => {
    const day = localDate(s.startAt, tz);
    return isBeingSent(s) && day >= rangeStart && day <= rangeEnd && !sending.includes(s);
  });
  const facts = groupWarnings(sending);
  const redFacts = facts.filter((f) => f.severity === "red");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const unticked = redFacts.filter((f) => !ticked.has(f.key)).length;

  return (
    <Dialog
      title={`Publish ${bundle.area.name}, week of ${fmtDate(bundle.weekStart, { year: true })}`}
      onClose={onClose}
      busy={busy}
      className="max-w-lg"
    >

        {result ? (
          <>
            {(() => {
              const failed = result.failed ?? result.errors.length;
              const attempted = result.attempted ?? result.shiftCount + failed;
              const box =
                failed === 0
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : result.shiftCount === 0
                    ? "border-red-200 bg-red-50 text-red-900"
                    : "border-amber-200 bg-amber-50 text-amber-900";
              return (
                <div role="status" className={`rounded-md border p-3 text-sm ${box}`}>
                  <div>
                    {failed === 0
                      ? `✓ ${result.shiftCount} shift${result.shiftCount === 1 ? "" : "s"} published to Square and checked there`
                      : result.shiftCount === 0
                        ? `Nothing was published. All ${attempted} shift${attempted === 1 ? "" : "s"} failed.`
                        : `${result.shiftCount} of ${attempted} shifts published. ${failed} did not go through — staff do not see ${failed === 1 ? "it" : "them"}.`}
                  </div>
                  <div className="text-xs">
                    {result.created} created · {result.updated} updated · {result.deleted} removed
                  </div>
                  {!!result.recreated && (
                    <div className="text-xs">
                      {result.recreated} of the created had been deleted in Square and were put back, as this schedule shows
                    </div>
                  )}
                </div>
              );
            })()}
            {result.errors.length > 0 && (
              <div className="max-h-56 overflow-y-auto rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <strong>
                  {result.errors.length} shift{result.errors.length === 1 ? "" : "s"} not published — fix {result.errors.length === 1 ? "it" : "them"} and press Publish again:
                </strong>
                {result.errors.map((e, i) => (
                  <div key={i} className="mt-1">{plainDates(e)}</div>
                ))}
                <div className="mt-2 text-red-700">These lines are kept in the Publish Log.</div>
              </div>
            )}
            <div className="flex justify-end">
              <button className="btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="text-sm text-zinc-600">
              {sending.length} shift{sending.length === 1 ? "" : "s"} to send between these dates
              {bundle.pendingDeletes > 0 && ` · ${bundle.pendingDeletes} pending deletion(s) this week`}.
              Employees are notified by Square.
            </div>

            {(overwrites.length > 0 || overwritesNote) && (
              <div className="max-h-40 overflow-y-auto rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {overwrites.length > 0 && (
                  <>
                    <strong>You will replace what staff see:</strong>
                    {overwrites.map((o) => (
                      <div key={o.shiftId}>
                        {plainDates(o.staffSee)} → <strong>{plainDates(o.willBe)}</strong>
                      </div>
                    ))}
                  </>
                )}
                {overwritesNote && <div>{overwritesNote}</div>}
              </div>
            )}

            {leftOut.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <strong>
                  {leftOut.length === 1 ? "1 evening shift" : `${leftOut.length} evening shifts`} will not be sent:
                </strong>
                {leftOut.map((s) => (
                  <div key={s.id}>
                    {bundle.locationEmployees.find((e) => e.id === s.employeeId)?.displayName ?? "Open shift"},{" "}
                    {fmtDate(localDate(s.startAt, tz), { weekday: true })}, {fmtTime(localTime(s.startAt, tz))}–
                    {fmtTime(localTime(s.endAt, tz))}
                  </div>
                ))}
                <div className="mt-1">To include {leftOut.length === 1 ? "it" : "them"}, set &quot;To&quot; one day later.</div>
              </div>
            )}

            {/* pre-publish warnings: facts touching shifts being sent; a tick per red fact is an acknowledgement, not a block */}
            {facts.length > 0 && (
              <div
                className={`max-h-56 space-y-1 overflow-y-auto rounded-md border p-3 text-xs ${
                  redFacts.length > 0 ? "border-red-200 bg-red-50" : "border-amber-200 bg-amber-50"
                }`}
              >
                <strong>
                  {facts.length} warning{facts.length === 1 ? "" : "s"} on the shifts you are sending
                  {redFacts.length > 0 && ` (${redFacts.length} red)`}:
                </strong>
                {facts.map((f) => {
                  const times = f.shiftIds.length > 1 ? ` · ${f.shiftIds.length} shifts` : "";
                  return f.severity === "red" ? (
                    <label key={f.key} className="flex min-h-6 cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={ticked.has(f.key)}
                        onChange={(e) =>
                          setTicked((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(f.key);
                            else next.delete(f.key);
                            return next;
                          })
                        }
                      />
                      <span>
                        <WarningMark severity="red" className="mr-1" />
                        {plainDates(f.message)}
                        <span className="text-zinc-600">{times}</span>
                      </span>
                    </label>
                  ) : (
                    <div key={f.key} className="pl-5">
                      <WarningMark severity="warn" className="mr-1" />
                      {plainDates(f.message)}
                      <span className="text-zinc-600">{times}</span>
                    </div>
                  );
                })}
                <div className="pt-1 text-zinc-600">
                  {redFacts.length > 0
                    ? "Warnings never stop a publish. Tick each red one to say you have seen it."
                    : "Warnings never stop a publish."}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="label">From</span>
                <input type="date" className="input w-full" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} />
              </label>
              <label className="block">
                <span className="label">To</span>
                <input type="date" className="input w-full" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} />
              </label>
            </div>
            <label className="block">
              <span className="label">Notify</span>
              <select className="input w-full" value={audience} onChange={(e) => setAudience(e.target.value as typeof audience)}>
                <option value="AFFECTED">Affected employees (default)</option>
                <option value="ALL">All employees at the location</option>
                <option value="NONE">No notifications</option>
              </select>
            </label>

            {error && (
              <p className="text-sm text-red-700" role="alert">
                {plainDates(error)}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              {unticked > 0 && (
                <span id="publish-blocked" className="mr-auto text-sm text-red-700">
                  Tick {unticked} red warning{unticked === 1 ? "" : "s"} first
                </span>
              )}
              <button className="btn-secondary" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button
                className="btn-primary"
                disabled={busy || (sending.length === 0 && bundle.pendingDeletes === 0) || unticked > 0}
                aria-describedby={unticked > 0 ? "publish-blocked" : undefined}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    const res = await api<PublishResponse>("/api/publish", {
                      method: "POST",
                      json: { scheduleId: bundle.schedule.id, audience, rangeStart, rangeEnd },
                    });
                    setResult(res.result);
                    await onPublished();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Publish failed");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? "Publishing…" : "Publish to Square"}
              </button>
            </div>
          </>
        )}
    </Dialog>
  );
}

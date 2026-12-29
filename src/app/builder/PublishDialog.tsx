"use client";

import { useState } from "react";
import { api } from "../ui/api";
import type { Bundle, Overwrite } from "./types";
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
  const facts = groupWarnings(sending);
  const redFacts = facts.filter((f) => f.severity === "red");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const unticked = redFacts.filter((f) => !ticked.has(f.key)).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="card w-full max-w-lg space-y-4 p-5" onClick={(e) => e.stopPropagation()}>
        <h2 className="font-semibold">
          Publish {bundle.area.name} — week of {bundle.weekStart}
        </h2>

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
                <div className={`rounded-md border p-3 text-sm ${box}`}>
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
                  <div key={i} className="mt-1">{e}</div>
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
                        {o.staffSee} → <strong>{o.willBe}</strong>
                      </div>
                    ))}
                  </>
                )}
                {overwritesNote && <div>{overwritesNote}</div>}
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
                    <label key={f.key} className="flex cursor-pointer items-start gap-2">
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
                        🔴 {f.message}
                        <span className="text-zinc-500">{times}</span>
                      </span>
                    </label>
                  ) : (
                    <div key={f.key} className="pl-5">
                      ⚠️ {f.message}
                      <span className="text-zinc-500">{times}</span>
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
              <div>
                <label className="label">From</label>
                <input type="date" className="input w-full" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} />
              </div>
              <div>
                <label className="label">To</label>
                <input type="date" className="input w-full" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} />
              </div>
            </div>
            <div>
              <label className="label">Notify</label>
              <select className="input w-full" value={audience} onChange={(e) => setAudience(e.target.value as typeof audience)}>
                <option value="AFFECTED">Affected employees (default)</option>
                <option value="ALL">All employees at the location</option>
                <option value="NONE">No notifications</option>
              </select>
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button
                className="btn-primary"
                disabled={busy || (sending.length === 0 && bundle.pendingDeletes === 0) || unticked > 0}
                title={unticked > 0 ? `Tick the ${unticked} red warning${unticked === 1 ? "" : "s"} first` : undefined}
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
      </div>
    </div>
  );
}

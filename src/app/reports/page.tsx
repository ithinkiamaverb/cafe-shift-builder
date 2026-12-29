"use client";

import { useCallback, useEffect, useState } from "react";
import Nav from "../ui/Nav";
import { api } from "../ui/api";
import { fmtDate } from "../ui/dates";

interface DayRow {
  date: string;
  scheduledH: number;
  scheduledCents: number;
  actualH: number;
  actualCents: number;
  hasActuals: boolean;
  salesCents: number | null;
  laborPct: number | null;
}
interface EmployeeRow {
  employeeId: string;
  name: string;
  scheduledH: number;
  scheduledCents: number;
  actualH: number;
  actualCents: number;
  varianceH: number;
}
interface Report {
  location: { id: string; name: string };
  weekStart: string;
  perDay: DayRow[];
  employees: EmployeeRow[];
}

function mondayOf(d: Date): string {
  const day = (d.getDay() + 6) % 7;
  return new Date(d.getTime() - day * 24 * 3_600_000).toLocaleDateString("en-CA");
}
function addDays(dateStr: string, n: number): string {
  return new Date(new Date(`${dateStr}T12:00:00`).getTime() + n * 24 * 3_600_000).toLocaleDateString("en-CA");
}

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function ReportsPage() {
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [locationId, setLocationId] = useState("");
  // default to LAST week — that's the completed one worth reviewing
  const [weekStart, setWeekStart] = useState(addDays(mondayOf(new Date()), -7));
  const [report, setReport] = useState<Report | null>(null);
  const [squareEnv, setSquareEnv] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const meta = await api<{ locations: Array<{ id: string; name: string }>; squareEnv: string }>("/api/meta");
      setLocations(meta.locations);
      setSquareEnv(meta.squareEnv);
      setLocationId(meta.locations[0]?.id ?? "");
    })();
  }, []);

  const load = useCallback(async () => {
    if (!locationId) return;
    setLoading(true);
    setError(null);
    try {
      const r = await api<Report>(
        `/api/reports/variance?locationId=${encodeURIComponent(locationId)}&weekStart=${weekStart}`,
      );
      setReport(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load report");
    } finally {
      setLoading(false);
    }
  }, [locationId, weekStart]);

  useEffect(() => {
    void load();
  }, [load]);

  const fmt$ = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;
  // Rounds before adding the sign, so a tiny difference reads "0.0h", not "-0.0h".
  const signed = (h: number) => {
    const r = Math.round(h * 10) / 10;
    return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(1)}h`;
  };
  const fmtH = (h: number) => `${h.toFixed(1)}h`;

  return (
    <>
      <Nav squareEnv={squareEnv} />
      <main id="main" className="mx-auto max-w-screen-xl space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold">Scheduled vs Actual</h1>
          <select className="input ml-4" aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <div className="flex items-center rounded-md border border-zinc-300 bg-white">
            <button className="px-2 py-1.5 text-sm hover:bg-zinc-100 cursor-pointer" aria-label="Previous week" onClick={() => setWeekStart(addDays(weekStart, -7))}>
              ←
            </button>
            <span className="border-x border-zinc-200 px-3 py-1.5 text-sm">Week of {fmtDate(weekStart, { year: true })}</span>
            <button className="px-2 py-1.5 text-sm hover:bg-zinc-100 cursor-pointer" aria-label="Next week" onClick={() => setWeekStart(addDays(weekStart, 7))}>
              →
            </button>
          </div>
          {loading && <span className="text-sm text-zinc-500">loading…</span>}
        </div>

        {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

        {report && (
          <>
            <div className="card overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                    <th className="px-3 py-2">Day</th>
                    <th className="px-3 py-2 text-right">Scheduled</th>
                    <th className="px-3 py-2 text-right">Actual</th>
                    <th className="px-3 py-2 text-right">Difference</th>
                    <th className="px-3 py-2 text-right">Scheduled $</th>
                    <th className="px-3 py-2 text-right">Actual $</th>
                    <th className="px-3 py-2 text-right">Sales</th>
                    <th className="px-3 py-2 text-right">Actual labor %</th>
                  </tr>
                </thead>
                <tbody>
                  {report.perDay.map((d, i) => {
                    const diff = d.actualH - d.scheduledH;
                    return (
                      <tr key={d.date} className="border-b border-zinc-100">
                        <td className="px-3 py-2 font-medium">
                          {DAY_LABELS[i]} <span className="text-zinc-500">{fmtDate(d.date)}</span>
                        </td>
                        <td className="px-3 py-2 text-right">{fmtH(d.scheduledH)}</td>
                        <td className="px-3 py-2 text-right">{d.hasActuals ? fmtH(d.actualH) : "—"}</td>
                        <td
                          className={`px-3 py-2 text-right font-medium ${
                            !d.hasActuals ? "text-zinc-500" : Math.abs(diff) < 0.5 ? "text-zinc-500" : diff > 0 ? "text-red-700" : "text-emerald-700"
                          }`}
                        >
                          {d.hasActuals ? signed(diff) : "—"}
                        </td>
                        <td className="px-3 py-2 text-right">{fmt$(d.scheduledCents)}</td>
                        <td className="px-3 py-2 text-right">{d.hasActuals ? fmt$(d.actualCents) : "—"}</td>
                        <td className="px-3 py-2 text-right">{d.salesCents != null ? fmt$(d.salesCents) : "—"}</td>
                        <td className="px-3 py-2 text-right">{d.laborPct != null ? `${d.laborPct}%` : "—"}</td>
                      </tr>
                    );
                  })}
                  <tr className="bg-zinc-50 font-medium">
                    <td className="px-3 py-2">Week</td>
                    <td className="px-3 py-2 text-right">{fmtH(report.perDay.reduce((s, d) => s + d.scheduledH, 0))}</td>
                    <td className="px-3 py-2 text-right">{fmtH(report.perDay.reduce((s, d) => s + d.actualH, 0))}</td>
                    <td className="px-3 py-2 text-right">
                      {(() => {
                        const diff = report.perDay.reduce((s, d) => s + d.actualH - d.scheduledH, 0);
                        return signed(diff);
                      })()}
                    </td>
                    <td className="px-3 py-2 text-right">{fmt$(report.perDay.reduce((s, d) => s + d.scheduledCents, 0))}</td>
                    <td className="px-3 py-2 text-right">{fmt$(report.perDay.reduce((s, d) => s + d.actualCents, 0))}</td>
                    <td className="px-3 py-2 text-right">
                      {fmt$(report.perDay.reduce((s, d) => s + (d.salesCents ?? 0), 0))}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {(() => {
                        const sales = report.perDay.reduce((s, d) => s + (d.salesCents ?? 0), 0);
                        const cost = report.perDay.reduce((s, d) => s + d.actualCents, 0);
                        return sales > 0 ? `${Math.round((cost / sales) * 100)}%` : "—";
                      })()}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="card overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                    <th className="px-3 py-2">Employee (biggest difference first)</th>
                    <th className="px-3 py-2 text-right">Scheduled</th>
                    <th className="px-3 py-2 text-right">Actual</th>
                    <th className="px-3 py-2 text-right">Difference</th>
                    <th className="px-3 py-2 text-right">Actual $</th>
                  </tr>
                </thead>
                <tbody>
                  {report.employees.map((e) => (
                    <tr key={e.employeeId} className="border-b border-zinc-100">
                      <td className="px-3 py-2 font-medium">{e.name}</td>
                      <td className="px-3 py-2 text-right">{fmtH(e.scheduledH)}</td>
                      <td className="px-3 py-2 text-right">{fmtH(e.actualH)}</td>
                      <td
                        className={`px-3 py-2 text-right font-medium ${
                          Math.abs(e.varianceH) < 0.5 ? "text-zinc-500" : e.varianceH > 0 ? "text-red-700" : "text-emerald-700"
                        }`}
                      >
                        {signed(e.varianceH)}
                      </td>
                      <td className="px-3 py-2 text-right">{fmt$(e.actualCents)}</td>
                    </tr>
                  ))}
                  {report.employees.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-zinc-500">
                        No scheduled or actual hours for this week.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-zinc-500">
              Scheduled = shifts in this app (all areas at the location). Actual = closed Square
              timecards. Red = worked more than scheduled; green = less. Days showing — have no
              timecard data.
            </p>
          </>
        )}
      </main>
    </>
  );
}

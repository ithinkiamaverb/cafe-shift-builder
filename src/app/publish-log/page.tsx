"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Nav from "../ui/Nav";
import { api } from "../ui/api";
import { fmtDate } from "../ui/dates";

interface Entry {
  id: number;
  managerName: string | null;
  locationId: string | null;
  workAreaId: number | null;
  rangeStart: string | null;
  rangeEnd: string | null;
  shiftCount: number;
  attempted: number | null;
  failed: number;
  errors: string[];
  audience: string;
  createdAt: string;
}

export default function PublishLogPage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [areas, setAreas] = useState<Array<{ id: number; name: string }>>([]);
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [squareEnv, setSquareEnv] = useState<string>();

  useEffect(() => {
    void (async () => {
      const [res, meta] = await Promise.all([
        api<{ entries: Entry[]; areas: Array<{ id: number; name: string }>; locations: Array<{ id: string; name: string }> }>("/api/publish-log"),
        api<{ squareEnv: string }>("/api/meta"),
      ]);
      setEntries(res.entries);
      setAreas(res.areas);
      setLocations(res.locations);
      setSquareEnv(meta.squareEnv);
    })();
  }, []);

  const areaName = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const locName = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);

  return (
    <>
      <Nav squareEnv={squareEnv} />
      <main id="main" className="mx-auto max-w-screen-lg space-y-4 p-4">
        <h1 className="text-xl font-bold">Publish Log</h1>
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                <th className="px-3 py-2">When</th>
                <th className="px-3 py-2">Who</th>
                <th className="px-3 py-2">Location / Area</th>
                <th className="px-3 py-2">Week</th>
                <th className="px-3 py-2">Shifts</th>
                <th className="px-3 py-2">Notified</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <Fragment key={e.id}>
                  <tr className={`border-b border-zinc-100 ${e.failed > 0 ? "bg-red-50" : ""}`}>
                    <td className="px-3 py-2">{new Date(e.createdAt).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                    <td className="px-3 py-2 font-medium">{e.managerName ?? "—"}</td>
                    <td className="px-3 py-2">
                      {e.locationId ? locName.get(e.locationId) ?? e.locationId : "—"}
                      {e.workAreaId != null && ` / ${areaName.get(e.workAreaId) ?? e.workAreaId}`}
                    </td>
                    <td className="px-3 py-2">{e.rangeStart ? fmtDate(e.rangeStart, { year: true }) : "—"}</td>
                    <td className="px-3 py-2">
                      {e.attempted != null && e.attempted !== e.shiftCount ? `${e.shiftCount} of ${e.attempted}` : e.shiftCount}
                      {e.failed > 0 && <span className="ml-2 font-semibold text-red-700">{e.failed} failed</span>}
                    </td>
                    <td className="px-3 py-2 text-xs text-zinc-500">{e.audience}</td>
                  </tr>
                  {e.errors.length > 0 && (
                    <tr className="border-b border-zinc-100 bg-red-50">
                      <td colSpan={6} className="px-3 pb-2 text-xs text-red-800">
                        {e.errors.map((line, i) => (
                          <div key={i}>{line}</div>
                        ))}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {entries.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-zinc-500">
                    Nothing published yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </main>
    </>
  );
}

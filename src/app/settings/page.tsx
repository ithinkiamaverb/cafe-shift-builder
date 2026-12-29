"use client";

import { useCallback, useEffect, useState } from "react";
import Nav from "../ui/Nav";
import { api } from "../ui/api";
import { agoParts } from "@/lib/ago";

interface Manager {
  id: number;
  name: string;
  email: string;
  locationIds: string[] | null; // null/[] = all locations (admin)
  lastSignInAt: string | null;
  lastSeenAt: string | null;
  lastPublishAt: string | null;
  publishCount: number;
}
interface Location {
  id: string;
  name: string;
}

export default function SettingsPage() {
  const [managers, setManagers] = useState<Manager[]>([]);
  const [me, setMe] = useState<{ id: number; locationIds: string[] | null } | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [squareEnv, setSquareEnv] = useState<string>();
  const [otWarn, setOtWarn] = useState("38");
  const [otRed, setOtRed] = useState("40");
  const [saved, setSaved] = useState(false);
  const [newManager, setNewManager] = useState({ name: "", email: "", password: "" });
  const [newManagerLocations, setNewManagerLocations] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = me ? !me.locationIds || me.locationIds.length === 0 : false;

  const load = useCallback(async () => {
    const [meta, settings] = await Promise.all([
      api<{ manager: { id: number; locationIds: string[] | null }; locations: Location[]; squareEnv: string }>("/api/meta"),
      api<{ overtime: { warn: number; red: number } }>("/api/settings"),
    ]);
    setMe(meta.manager);
    setLocations(meta.locations);
    setSquareEnv(meta.squareEnv);
    setOtWarn(String(settings.overtime.warn));
    setOtRed(String(settings.overtime.red));
    const admin = !meta.manager.locationIds || meta.manager.locationIds.length === 0;
    if (admin) {
      const m = await api<{ managers: Manager[] }>("/api/managers");
      setManagers(m.managers);
    }
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  function scopeNames(m: Manager): string[] {
    return (m.locationIds ?? []).map((id) => (locations.find((l) => l.id === id)?.name ?? id));
  }

  // A time on its first line, the date or count on a small second line, never wrapped.
  function when(at: string | null, extra?: string) {
    const { main, sub } = agoParts(at);
    const second = [sub, extra].filter(Boolean).join(" · ");
    return (
      <td className={`whitespace-nowrap py-2 pr-4 align-top text-xs ${at ? "text-zinc-700" : "text-zinc-500"}`}>
        <div>{main}</div>
        {second && <div className="text-zinc-500">{second}</div>}
      </td>
    );
  }

  return (
    <>
      <Nav squareEnv={squareEnv} />
      <main id="main" className="mx-auto max-w-4xl space-y-6 p-4">
        <h1 className="text-xl font-bold">Settings</h1>
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>
        )}

        {!isAdmin && me && (
          <div className="rounded-md border border-zinc-200 bg-zinc-100 p-3 text-sm text-zinc-600">
            Your login is scoped to{" "}
            <strong>{(me.locationIds ?? []).map((id) => locations.find((l) => l.id === id)?.name ?? id).join(", ")}</strong>
            . Company-wide settings and manager accounts are handled by an all-locations admin.
          </div>
        )}

        {isAdmin && (
          <section className="card space-y-3 p-4">
            <h2 className="font-semibold">Overtime thresholds</h2>
            <p className="text-sm text-zinc-500">
              Weekly scheduled hours: warn at the first number, red at the second (default 38 and 40).
            </p>
            <div className="flex items-end gap-3">
              <label className="block">
                <span className="label">Warn at (hours)</span>
                <input className="input w-24" type="number" value={otWarn} onChange={(e) => setOtWarn(e.target.value)} />
              </label>
              <label className="block">
                <span className="label">Red at (hours)</span>
                <input className="input w-24" type="number" value={otRed} onChange={(e) => setOtRed(e.target.value)} />
              </label>
              <button
                className="btn-primary"
                onClick={async () => {
                  await api("/api/settings", {
                    method: "PATCH",
                    json: { overtime: { warn: Number(otWarn), red: Number(otRed) } },
                  });
                  setSaved(true);
                  setTimeout(() => setSaved(false), 2000);
                }}
              >
                {saved ? "Saved ✓" : "Save"}
              </button>
            </div>
          </section>
        )}

        {isAdmin && (
          <section className="card space-y-3 p-4">
            <h2 className="font-semibold">Managers</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                    <th className="py-1 pr-4 font-normal">Manager</th>
                    <th className="py-1 pr-4 font-normal">Sees</th>
                    <th className="whitespace-nowrap py-1 pr-4 font-normal">Last signed in</th>
                    <th className="whitespace-nowrap py-1 pr-4 font-normal">Last active</th>
                    <th className="whitespace-nowrap py-1 pr-4 font-normal">Last publish</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {managers.map((m) => (
                    <tr key={m.id} className="border-b border-zinc-100">
                      <td className="min-w-[13rem] py-2 pr-4 align-top">
                        <div className="font-medium">{m.name}</div>
                        <div className="text-xs text-zinc-500 [overflow-wrap:anywhere]">{m.email}</div>
                      </td>
                      <td className="py-2 pr-4 align-top">
                        {!m.locationIds || m.locationIds.length === 0 ? (
                          <span className="badge whitespace-nowrap bg-violet-100 text-violet-800">All locations</span>
                        ) : locations.length > 1 && new Set(m.locationIds).size >= locations.length ? (
                          // Every café ticked, which is not the same as the all-locations admin above.
                          <span className="badge whitespace-nowrap bg-sky-100 text-sky-800" title={scopeNames(m).join(", ")}>
                            All {locations.length} cafés
                          </span>
                        ) : (
                          <div className="flex max-w-[13rem] flex-wrap gap-1">
                            {scopeNames(m).map((n) => (
                              <span key={n} className="badge whitespace-nowrap bg-sky-100 text-sky-800">
                                {n}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      {when(m.lastSignInAt)}
                      {when(m.lastSeenAt)}
                      {when(m.lastPublishAt, m.publishCount > 0 ? `${m.publishCount} in all` : undefined)}
                      <td className="py-2 text-right align-top">
                        {me && m.id !== me.id && (
                          <button
                            className="text-xs text-red-700 hover:underline cursor-pointer"
                            onClick={async () => {
                              if (!confirm(`Remove manager ${m.name}?`)) return;
                              await api(`/api/managers/${m.id}`, { method: "DELETE" });
                              await load();
                            }}
                          >
                            remove
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-zinc-500">
              &quot;Last signed in&quot; is the last login (a login lasts 30 days). &quot;Last active&quot; is the last time the person
              opened a page or made a change, to within 10 minutes; it is recorded from 2026-11-17 on.
            </p>

            <div className="space-y-3 rounded-md border border-zinc-200 bg-zinc-50 p-3">
              <div className="flex flex-wrap items-end gap-3">
                <label className="block">
                  <span className="label">Name</span>
                  <input className="input" value={newManager.name} onChange={(e) => setNewManager({ ...newManager, name: e.target.value })} />
                </label>
                <label className="block">
                  <span className="label">Email</span>
                  <input className="input" type="email" value={newManager.email} onChange={(e) => setNewManager({ ...newManager, email: e.target.value })} />
                </label>
                <label className="block">
                  <span className="label">Password (blank = Google sign-in only)</span>
                  <input className="input" type="password" value={newManager.password} onChange={(e) => setNewManager({ ...newManager, password: e.target.value })} />
                </label>
              </div>
              <div>
                <span className="label">Location access — check none for all-locations admin</span>
                <div className="flex flex-wrap gap-4">
                  {locations.map((l) => (
                    <label key={l.id} className="flex items-center gap-1.5 text-sm">
                      <input
                        type="checkbox"
                        checked={newManagerLocations.includes(l.id)}
                        onChange={(e) =>
                          setNewManagerLocations((prev) =>
                            e.target.checked ? [...prev, l.id] : prev.filter((x) => x !== l.id),
                          )
                        }
                      />
                      {l.name}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-zinc-500">
                  Scoped managers only see their locations&apos; schedules, roster, areas, requests,
                  and publish history — enforced server-side.
                </p>
              </div>
              <button
                className="btn-primary"
                disabled={
                  !newManager.name ||
                  !newManager.email ||
                  (newManager.password.length > 0 && newManager.password.length < 8)
                }
                onClick={async () => {
                  try {
                    await api("/api/managers", {
                      method: "POST",
                      json: { ...newManager, locationIds: newManagerLocations },
                    });
                    setNewManager({ name: "", email: "", password: "" });
                    setNewManagerLocations([]);
                    setError(null);
                    await load();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Failed");
                  }
                }}
              >
                Add manager
              </button>
              <p className="text-xs text-zinc-500">
                Use their Google Workspace email so &quot;Sign in with Google&quot; works. Adding an
                existing email resets that manager&apos;s password and location access.
              </p>
            </div>
          </section>
        )}

        <section className="card space-y-2 p-4 text-sm text-zinc-600">
          <h2 className="font-semibold text-zinc-900">Environment</h2>
          <p>
            Square environment: <strong>{squareEnv}</strong>, set with <code>SQUARE_ENV</code> in <code>.env</code>. In demo mode nothing leaves this computer.
          </p>
        </section>
      </main>
    </>
  );
}

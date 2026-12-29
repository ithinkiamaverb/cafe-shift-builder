"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Nav from "../ui/Nav";
import { api } from "../ui/api";
import { cleanSheet } from "@/lib/day-sheet/edit";
import { emptyDay, type DaySheet, type DaySheetDay } from "@/lib/day-sheet/types";
import { KITCHEN_CSS, KitchenPage } from "../print/day-sheet/kitchen";
import { DAY_SHEET_CSS, SheetBack, SheetEditing, SheetFront, TimelinePlaceholder } from "../print/day-sheet/sheet";

interface Meta {
  locations: Array<{ id: string; name: string }>;
  squareEnv: string;
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DOW = [1, 2, 3, 4, 5, 6, 0]; // DAYS[i] ↔ getDay()
const PAGE_PX = 7.9 * 96; // one printed page
const KITCHEN_PAGE_PX = 10.35 * 96;

/** Edit the day sheet where it prints: the weekday's sheet, with every line click-to-type. */
export default function DaySheetEditPage() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [locationId, setLocationId] = useState("");
  const [sheet, setSheet] = useState<DaySheet | null>(null);
  const [saved, setSaved] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [dayIdx, setDayIdx] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const frontRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Paper is white: keep the sheet light even when the app is in dark mode.
    const html = document.documentElement;
    const prev = html.dataset.theme;
    html.dataset.theme = "light";
    void (async () => {
      const m = await api<Meta>("/api/meta");
      setMeta(m);
      const q = new URLSearchParams(window.location.search);
      const want = q.get("locationId");
      setLocationId(m.locations.find((l) => l.id === want)?.id ?? m.locations[0]?.id ?? "");
      const dow = Number(q.get("day"));
      if (q.has("day") && DOW.includes(dow)) setDayIdx(DOW.indexOf(dow));
    })();
    return () => {
      if (prev) html.dataset.theme = prev;
      else delete html.dataset.theme;
    };
  }, []);

  useEffect(() => {
    if (!locationId) return;
    void (async () => {
      try {
        const r = await api<{ sheet: DaySheet; saved: boolean }>(`/api/day-sheet?locationId=${encodeURIComponent(locationId)}`);
        setSheet(r.sheet);
        setSaved(r.saved);
        setDirty(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load");
      }
    })();
  }, [locationId]);

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  });

  const kitchen = sheet?.layout === "notes-left";

  // The front page grows past one sheet of paper when the checklist is too long to print.
  useLayoutEffect(() => {
    const page = frontRef.current?.firstElementChild as HTMLElement | null;
    setTooLong(!!page && page.offsetHeight > (kitchen ? KITCHEN_PAGE_PX : PAGE_PX) + 1);
  });

  const dowKey = String(DOW[dayIdx]);
  const day: DaySheetDay = sheet?.days[dowKey] ?? emptyDay();
  const locName = meta?.locations.find((l) => l.id === locationId)?.name ?? "";

  function setDay(next: DaySheetDay) {
    if (!sheet) return;
    setSheet({ ...sheet, days: { ...sheet.days, [dowKey]: next } });
    setDirty(true);
  }

  function switchLocation(id: string) {
    if (dirty && !confirm("You have unsaved changes. Switch café and lose them?")) return;
    setLocationId(id);
  }

  async function save() {
    if (!sheet) return;
    setError(null);
    const next = cleanSheet(sheet);
    try {
      await api("/api/day-sheet", { method: "PUT", json: { locationId, sheet: next } });
      setSheet(next);
      setSaved(true);
      setDirty(false);
      setMsg("Saved — the next print uses it");
      setTimeout(() => setMsg(null), 3000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    }
  }

  return (
    <>
      <Nav squareEnv={meta?.squareEnv} />
      <div className="ds-root">
        <style>{kitchen ? DAY_SHEET_CSS + KITCHEN_CSS : DAY_SHEET_CSS}</style>
        {/* 49px: below the app menu, which is sticky too */}
        <div className="ds-toolbar flex-wrap" style={{ top: 49 }}>
          <select className="input w-56" value={locationId} onChange={(e) => switchLocation(e.target.value)}>
            {meta?.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-1">
            {DAYS.map((d, i) => (
              <button
                key={d}
                className={`rounded-md px-3 py-1.5 text-sm cursor-pointer ${i === dayIdx ? "bg-zinc-900 text-white" : "border border-zinc-300 hover:bg-zinc-100"}`}
                onClick={() => setDayIdx(i)}
              >
                {d.slice(0, 3)}
              </button>
            ))}
          </div>
          <button className="btn-primary" disabled={!dirty} onClick={save}>
            {dirty ? "Save changes" : "Saved"}
          </button>
          {msg && <span className="text-sm text-emerald-700">{msg}</span>}
          {error && <span className="text-sm text-red-700">{error}</span>}
          {tooLong && <span className="text-sm font-medium text-red-700">⚠️ {DAYS[dayIdx]}&apos;s sheet is longer than one page — the red part gets cut off when printed.</span>}
        </div>

        <div className="mx-auto max-w-[10.4in] space-y-1 px-1 pt-3 text-sm text-zinc-700">
          <p>
            <b>Click any line to change it.</b> Enter adds a line below; × (shown on hover) removes one; &ldquo;+&nbsp;task&rdquo; appears in
            each box&apos;s corner. Each weekday is its own sheet{kitchen ? "." : " — the back page is the same every day."}
          </p>
          {!saved && sheet && (
            <p className="text-amber-800">
              {sheet.source
                ? "This is the checklist checklist this café starts with. Save an edit and your version prints from then on."
                : "No checklist for this café yet — add stations and tasks below."}
            </p>
          )}
        </div>

        {sheet && kitchen && (
          <SheetEditing>
            <div ref={frontRef}>
              <KitchenPage key={dowKey} weekday={DAYS[dayIdx]} day={day} onChange={setDay} />
            </div>
          </SheetEditing>
        )}
        {sheet && !kitchen && (
          <SheetEditing>
            <div ref={frontRef}>
              <SheetFront title={DAYS[dayIdx]} sub={`${locName} · every ${DAYS[dayIdx]}`} day={day} timeline={<TimelinePlaceholder />} onChange={setDay} />
            </div>
            <SheetBack
              sheet={sheet}
              title="Back page — the same every day"
              onChange={(back) => {
                setSheet({ ...sheet, back });
                setDirty(true);
              }}
            />
          </SheetEditing>
        )}
      </div>
    </>
  );
}

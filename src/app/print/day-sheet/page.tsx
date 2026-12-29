"use client";

import { useEffect, useState } from "react";
import { api } from "../../ui/api";
import { localDate, type Bundle } from "../../builder/types";
import { emptyDay, type DaySheet } from "@/lib/day-sheet/types";
import { KITCHEN_CSS, KitchenPage } from "./kitchen";
import { DAY_SHEET_CSS, longDate, SheetBack, SheetFront, SheetTimeline } from "./sheet";

export default function DaySheetPrintPage() {
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [sheet, setSheet] = useState<DaySheet | null>(null);
  const [dates, setDates] = useState<string[]>([]);
  const [withBack, setWithBack] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Paper is white: keep the preview light even when the app is in dark mode.
    const html = document.documentElement;
    const prev = html.dataset.theme;
    html.dataset.theme = "light";
    const q = new URLSearchParams(window.location.search);
    const locationId = q.get("locationId") ?? "";
    const workAreaId = q.get("workAreaId") ?? "";
    const weekStart = q.get("weekStart") ?? "";
    setDates((q.get("dates") ?? "").split(",").filter(Boolean));
    void (async () => {
      try {
        const [b, s] = await Promise.all([
          api<Bundle>(`/api/schedule?locationId=${encodeURIComponent(locationId)}&workAreaId=${workAreaId}&weekStart=${weekStart}`),
          api<{ sheet: DaySheet }>(`/api/day-sheet?locationId=${encodeURIComponent(locationId)}`),
        ]);
        setBundle(b);
        setSheet(s.sheet);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load");
      }
    })();
    return () => {
      if (prev) html.dataset.theme = prev;
      else delete html.dataset.theme;
    };
  }, []);

  if (error) return <p className="p-6 text-red-700">{error}</p>;
  if (!bundle || !sheet) return <p className="p-6 text-sm text-zinc-500">Loading…</p>;

  const tz = bundle.location.timezone;
  const kitchen = sheet.layout === "notes-left";
  const unpublished = bundle.shifts.filter(
    (s) => dates.includes(localDate(s.startAt, tz)) && s.status !== "published",
  ).length;

  return (
    <div className="ds-root">
      <style>{kitchen ? DAY_SHEET_CSS + KITCHEN_CSS : DAY_SHEET_CSS}</style>
      <div className="ds-toolbar no-print">
        <button className="btn-primary" onClick={() => window.print()}>
          🖨 Print {dates.length === 1 ? "day sheet" : `${dates.length} day sheets`}
        </button>
        {!kitchen && (
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={withBack} onChange={(e) => setWithBack(e.target.checked)} />
            Include back page (cash + fridge temps) — print double-sided
          </label>
        )}
        {unpublished > 0 && (
          <span className="text-sm text-amber-700">
            ⚠️ {unpublished} shift{unpublished === 1 ? "" : "s"} on {dates.length === 1 ? "this day" : "these days"} not published to Square yet
          </span>
        )}
        <a className="ml-auto text-sm text-zinc-600 underline" href={`/day-sheet?locationId=${encodeURIComponent(bundle.location.id)}${dates.length === 1 ? `&day=${new Date(`${dates[0]}T12:00:00`).getDay()}` : ""}`}>
          Edit checklist
        </a>
      </div>
      {dates.map((date) => {
        const dow = new Date(`${date}T12:00:00`).getDay();
        const day = sheet.days[String(dow)] ?? emptyDay();
        if (kitchen) {
          const [weekday, ...rest] = longDate(date).split(", ");
          return <KitchenPage key={date} weekday={weekday} date={date} dateLabel={rest.join(", ")} day={day} bundle={bundle} />;
        }
        return (
          <div key={date}>
            <SheetFront
              title={longDate(date)}
              sub={`${bundle.location.name} · ${bundle.area.name}`}
              day={day}
              timeline={<SheetTimeline bundle={bundle} date={date} />}
            />
            {withBack && <SheetBack sheet={sheet} title={`Today is ${longDate(date)}`} />}
          </div>
        );
      })}
    </div>
  );
}

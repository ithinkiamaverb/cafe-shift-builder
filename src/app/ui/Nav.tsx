"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { api } from "./api";

type Theme = "auto" | "dark" | "light";
const NEXT: Record<Theme, Theme> = { auto: "dark", dark: "light", light: "auto" };
const LABEL: Record<Theme, string> = { auto: "◐ Auto", dark: "● Dark", light: "○ Light" };

/** Cycles Auto (follow the Mac) → Dark → Light; remembered per browser. */
function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>("auto");
  useEffect(() => {
    try {
      const t = localStorage.getItem("theme");
      if (t === "dark" || t === "light") setTheme(t);
    } catch {}
  }, []);
  function choose(t: Theme) {
    setTheme(t);
    try {
      if (t === "auto") localStorage.removeItem("theme");
      else localStorage.setItem("theme", t);
    } catch {}
    if (t === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
  }
  return (
    <button
      className="min-h-6 text-sm text-zinc-500 hover:text-zinc-900 cursor-pointer"
      onClick={() => choose(NEXT[theme])}
      title="Theme: Auto follows your Mac's light/dark setting"
    >
      {LABEL[theme]}
    </button>
  );
}

const LINKS = [
  { href: "/builder", label: "Builder" },
  { href: "/availability", label: "Availability" },
  { href: "/roster", label: "Roster" },
  { href: "/areas", label: "Areas" },
  { href: "/positions", label: "Positions" },
  { href: "/requests", label: "Requests" },
  { href: "/reports", label: "Reports" },
  { href: "/publish-log", label: "Publish Log" },
  { href: "/settings", label: "Settings" },
];

export default function Nav({ squareEnv }: { squareEnv?: string }) {
  const pathname = usePathname();
  const current = LINKS.find((l) => pathname.startsWith(l.href))?.label;
  useEffect(() => {
    document.title = current ? `${current} · Shift Builder` : "Shift Builder";
  }, [current]);
  return (
    <nav aria-label="Main" className="sticky top-0 z-40 border-b border-zinc-200 bg-white">
      <div className="mx-auto flex max-w-screen-2xl items-center gap-0.5 overflow-x-auto whitespace-nowrap px-4 py-2 [&>*]:shrink-0">
        <a
          href="#main"
          className="sr-only rounded-md bg-white px-3 py-1.5 text-sm font-medium focus:not-sr-only"
        >
          Skip to content
        </a>
        <span className="mr-2 hidden xl:mr-4 text-sm font-bold tracking-tight sm:inline">Shift Builder</span>
        {LINKS.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            aria-current={current === l.label ? "page" : undefined}
            className={`rounded-md px-2.5 py-1.5 xl:px-3 text-sm font-medium ${
              pathname.startsWith(l.href)
                ? "bg-zinc-900 text-white"
                : "text-zinc-600 hover:bg-zinc-100"
            }`}
          >
            {l.label}
          </Link>
        ))}
        <div className="ml-auto flex items-center gap-3 pl-3">
          <ThemeSwitch />
          {squareEnv && (
            <span
              className={`badge ${
                squareEnv === "production"
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-800"
              }`}
              title="Square environment (SQUARE_ENV)"
            >
              {squareEnv}
            </span>
          )}
          <button
            className="min-h-6 text-sm text-zinc-500 hover:text-zinc-900 cursor-pointer"
            onClick={async () => {
              await api("/api/auth/logout", { method: "POST" });
              window.location.href = "/login";
            }}
          >
            Sign out
          </button>
        </div>
      </div>
    </nav>
  );
}

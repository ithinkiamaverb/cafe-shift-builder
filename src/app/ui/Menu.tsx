"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** A button that drops a small panel. Closes on Esc, on a click elsewhere, and after a choice. */
export default function Menu({
  label,
  title,
  buttonClass = "btn-secondary",
  panelClass = "right-0 w-64 p-2",
  onOpen,
  children,
}: {
  label: ReactNode;
  title?: string;
  buttonClass?: string;
  panelClass?: string;
  onOpen?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** Slide the panel sideways when it would run past the edge of the window. */
  function keepOnScreen() {
    const el = panel.current;
    if (!el) return;
    el.style.transform = "";
    const r = el.getBoundingClientRect();
    const over = r.right - (document.documentElement.clientWidth - 8);
    const dx = over > 0 ? -over : r.left < 8 ? 8 - r.left : 0;
    if (dx) el.style.transform = `translateX(${dx}px)`;
  }
  useEffect(() => {
    const close = () => ref.current?.removeAttribute("open");
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !ref.current?.open) return;
      close();
      ref.current.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <details ref={ref} className="relative" onToggle={(e) => {
        if (!e.currentTarget.open) return;
        keepOnScreen();
        onOpen?.();
      }}>
      <summary className={`${buttonClass} list-none [&::-webkit-details-marker]:hidden`} title={title}>
        {label} <span aria-hidden>▾</span>
      </summary>
      <div
        ref={panel}
        className={`absolute z-40 mt-1 rounded-md border border-zinc-300 bg-white shadow-lg ${panelClass}`}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("button, a")) ref.current?.removeAttribute("open");
        }}
      >
        {children}
      </div>
    </details>
  );
}

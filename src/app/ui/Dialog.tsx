"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/**
 * One dialog for the whole app, on the browser's own <dialog>: focus moves in and
 * back out, Tab stays inside, Esc closes, and long content scrolls.
 * `busy` blocks closing while something is being saved or sent.
 */
export default function Dialog({
  title,
  onClose,
  busy = false,
  className = "max-w-md",
  children,
}: {
  title: ReactNode;
  onClose: () => void;
  busy?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Close only when the press began on the backdrop: selecting text in a field and
  // letting go outside the box used to close it and lose the edit.
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const opener = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      opener?.focus?.();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`card m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto text-zinc-900 backdrop:bg-[#000]/50 ${className}`}
      onCancel={(e) => {
        if (e.target !== ref.current) return;
        e.preventDefault();
        if (!busy) onClose();
      }}
      onMouseDown={(e) => {
        pressedBackdrop.current = e.target === ref.current;
      }}
      onClick={(e) => {
        if (e.target === ref.current && pressedBackdrop.current && !busy) onClose();
      }}
    >
      <div className="space-y-4 p-5">
        <h2 id={titleId} className="font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}

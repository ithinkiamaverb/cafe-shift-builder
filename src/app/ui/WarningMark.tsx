/**
 * The two warning levels, drawn the same way on every screen. Shape differs as well as
 * color (red = octagon, amber = triangle), so the level reads without color vision.
 */
export default function WarningMark({ severity, className = "" }: { severity: "red" | "warn"; className?: string }) {
  const red = severity === "red";
  return (
    <svg
      viewBox="0 0 16 16"
      role="img"
      aria-label={red ? "Serious warning" : "Warning"}
      className={`inline-block h-3.5 w-3.5 shrink-0 align-[-0.15em] ${red ? "text-red-700" : "text-amber-500"} ${className}`}
    >
      <path fill="currentColor" d={red ? "M5 .8h6L15.2 5v6L11 15.2H5L.8 11V5z" : "M8 1 15.6 14.6H.4z"} />
      <path
        d={red ? "M8 4v4.6M8 11v1" : "M8 5.6v4.2M8 11.6v1"}
        stroke={red ? "var(--color-white)" : "#1c1917"}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

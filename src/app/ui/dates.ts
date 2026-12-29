/** "2027-01-04" → "Jan 4", or "Jan 4, 2027" when it is not this year and `year` is on. */
export function fmtDate(iso: string, opts: { weekday?: boolean; year?: boolean } = {}): string {
  const d = new Date(`${iso}T12:00:00`);
  const showYear = opts.year && d.getFullYear() !== new Date().getFullYear();
  return d.toLocaleDateString("en-US", {
    ...(opts.weekday && { weekday: "short" }),
    month: "short",
    day: "numeric",
    ...(showYear && { year: "numeric" }),
  });
}

/** Rewrites the ISO dates and 24-hour times inside a server message the way the grid shows them. */
export function plainDates(text: string): string {
  return text
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => fmtDate(d))
    .replace(/\b([01]\d|2[0-3]):([0-5]\d)\b/g, (_, h: string, m: string) => {
      const n = Number(h);
      return `${n % 12 || 12}${m === "00" ? "" : `:${m}`}${n >= 12 ? "p" : "a"}`;
    });
}

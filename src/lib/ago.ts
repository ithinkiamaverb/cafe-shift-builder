export function agoParts(
  when: string | Date | null | undefined,
  now: Date = new Date(),
  tz?: string,
): { main: string; sub?: string } {
  if (!when) return { main: "never" };
  const d = new Date(when);
  const dayKey = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: tz });
  const days = Math.round((Date.parse(dayKey(now)) - Date.parse(dayKey(d))) / 86_400_000);
  const time = d.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  if (days <= 0) return { main: `today ${time}` };
  if (days === 1) return { main: `yesterday ${time}` };
  const date = d.toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "numeric", day: "numeric" }).replace(",", "");
  return { main: `${days} days ago`, sub: date };
}

export function agoText(when: string | Date | null | undefined, now: Date = new Date(), tz?: string): string {
  const { main, sub } = agoParts(when, now, tz);
  return sub ? `${main} (${sub})` : main;
}

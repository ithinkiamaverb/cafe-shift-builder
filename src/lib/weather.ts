/**
 * Daily weather for builder day headers via Open-Meteo (free, no API key).
 * Coordinates come from the Square location. Cached in-memory for an hour;
 * any failure returns null — weather must never slow down or break the
 * builder.
 */

export interface DayWeather {
  emoji: string;
  hi: number; // °F
  lo: number;
}

const cache = new Map<string, { at: number; data: Record<string, DayWeather> | null }>();
const TTL_MS = 60 * 60_000;

function emojiFor(code: number): string {
  if (code === 0) return "☀️";
  if (code <= 2) return "🌤️";
  if (code === 3) return "☁️";
  if (code <= 48) return "🌫️";
  if (code <= 67) return "🌦️";
  if (code <= 77) return "🌨️";
  if (code <= 82) return "🌧️";
  if (code <= 86) return "🌨️";
  return "⛈️";
}

export async function getWeather(
  latitude: number,
  longitude: number,
  timezone: string,
  dates: string[],
): Promise<Record<string, DayWeather> | null> {
  // Open-Meteo forecasts ~16 days out; clamp the request to that window
  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 15 * 24 * 3_600_000).toISOString().slice(0, 10);
  const wanted = dates.filter((d) => d >= today && d <= horizon);
  if (wanted.length === 0) return null;

  const key = `${latitude.toFixed(3)},${longitude.toFixed(3)}:${wanted[0]}:${wanted[wanted.length - 1]}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;

  try {
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.searchParams.set("latitude", String(latitude));
    url.searchParams.set("longitude", String(longitude));
    url.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min");
    url.searchParams.set("temperature_unit", "fahrenheit");
    url.searchParams.set("timezone", timezone);
    url.searchParams.set("start_date", wanted[0]);
    url.searchParams.set("end_date", wanted[wanted.length - 1]);

    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`open-meteo ${res.status}`);
    const body = (await res.json()) as {
      daily?: {
        time?: string[];
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
      };
    };
    const out: Record<string, DayWeather> = {};
    (body.daily?.time ?? []).forEach((d, i) => {
      out[d] = {
        emoji: emojiFor(body.daily?.weather_code?.[i] ?? 0),
        hi: Math.round(body.daily?.temperature_2m_max?.[i] ?? 0),
        lo: Math.round(body.daily?.temperature_2m_min?.[i] ?? 0),
      };
    });
    cache.set(key, { at: Date.now(), data: out });
    return out;
  } catch {
    cache.set(key, { at: Date.now(), data: null }); // negative-cache failures too
    return null;
  }
}

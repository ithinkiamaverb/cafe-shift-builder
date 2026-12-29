import { getDb, schema } from "@/db/client";
import { eq } from "drizzle-orm";
import { emptySheet, type DaySheet } from "./types";
import sample from "./sample.json";

/** The checklist a café starts with, until a manager saves their own. */
const SEEDS: Record<string, DaySheet> = { DEMO_HARBOR: sample as DaySheet };

const key = (locationId: string) => `day_sheet:${locationId}`;

export async function getDaySheet(locationId: string): Promise<{ sheet: DaySheet; saved: boolean }> {
  const db = await getDb();
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key(locationId)));
  if (row?.value) return { sheet: row.value as DaySheet, saved: true };
  return { sheet: SEEDS[locationId] ?? emptySheet(), saved: false };
}

export async function saveDaySheet(locationId: string, sheet: DaySheet): Promise<void> {
  const db = await getDb();
  await db
    .insert(schema.appSettings)
    .values({ key: key(locationId), value: sheet })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: sheet } });
}

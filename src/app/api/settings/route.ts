import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { getOtThresholds } from "@/lib/services/schedule";

export const GET = guard(async () => {
  const ot = await getOtThresholds();
  return Response.json({ overtime: ot, squareEnv: process.env.SQUARE_ENV ?? "demo" });
});

export const PATCH = guard(async (req, _ctx, manager) => {
  requireAdmin(manager); // thresholds apply company-wide
  const body = await readJson<{ overtime?: { warn: number; red: number } }>(req);
  const db = await getDb();
  if (body.overtime) {
    await db
      .insert(schema.appSettings)
      .values({ key: "overtime", value: body.overtime })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: body.overtime } });
  }
  return Response.json({ ok: true });
});

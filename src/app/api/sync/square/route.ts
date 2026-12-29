import { guard } from "@/lib/api";
import { runSquareSync } from "@/lib/square/sync";

export const POST = guard(async () => {
  const summary = await runSquareSync();
  return Response.json({ summary });
});

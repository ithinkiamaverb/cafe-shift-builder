import { guard } from "@/lib/api";
import { getSyncStatus } from "@/lib/services/schedule";

export const GET = guard(async () => {
  return Response.json(await getSyncStatus());
});

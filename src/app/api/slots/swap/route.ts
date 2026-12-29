import { guard, readJson } from "@/lib/api";
import { requireScheduleLocation } from "@/lib/slot-guards";
import { swapOrMoveSlot } from "@/lib/services/slots";
import { by } from "@/lib/shift-history";

/**
 * Roles view drag and drop: swap the two shifts (targetShiftId given), or move
 * the source shift into an empty slot (targetSlotId + targetDate). Overlaps 409.
 */
export const POST = guard(async (req, _ctx, manager) => {
  const b = await readJson<{
    scheduleId?: number;
    sourceShiftId?: string;
    targetShiftId?: string;
    targetSlotId?: number;
    targetDate?: string;
  }>(req);
  if (!b.scheduleId || !b.sourceShiftId || (!b.targetShiftId && (!b.targetSlotId || !b.targetDate))) {
    return Response.json({ error: "scheduleId, sourceShiftId and either targetShiftId or (targetSlotId and targetDate) required" }, { status: 400 });
  }
  await requireScheduleLocation(b.scheduleId, manager);
  return Response.json(
    await swapOrMoveSlot({
      scheduleId: b.scheduleId,
      sourceShiftId: b.sourceShiftId,
      targetShiftId: b.targetShiftId,
      targetSlotId: b.targetSlotId,
      targetDate: b.targetDate,
      actor: by(manager, "Roles view"),
    }),
  );
});

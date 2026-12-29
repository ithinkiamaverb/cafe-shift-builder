
const HAS_MOD = /(^|[·\n])\s*MOD:/i;
const MOD_SEGMENT = /(^|\s*·\s*|\s*\n\s*)MOD:[^·\n]*/gi;

/**
 * Remove every "MOD: …" segment from a note and keep everything else (position labels such
 * as "Closing Toast", a manager's own text). A note with no MOD segment comes back exactly
 * as it was; a note that was only a MOD line becomes null.
 */
export function stripModLine(note: string | null | undefined): string | null {
  if (!note) return note ?? null;
  if (!HAS_MOD.test(note)) return note;
  const out = note.replace(MOD_SEGMENT, "").replace(/^\s*·\s*/, "").trim();
  return out || null;
}

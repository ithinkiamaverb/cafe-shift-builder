/**
 * Manager auth: scrypt password hashing (node:crypto, no native deps)
 * + DB-backed session tokens in an httpOnly cookie.
 */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { eq, lt } from "drizzle-orm";
import { getDb, schema } from "@/db/client";

const SESSION_COOKIE = "sid";
const SESSION_DAYS = 30;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split(":");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export async function createSession(managerId: number): Promise<string> {
  const db = await getDb();
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
  await db.insert(schema.sessions).values({ token, managerId, expiresAt });
  const now = new Date();
  await db.update(schema.managers).set({ lastSignInAt: now, lastSeenAt: now }).where(eq(schema.managers.id, managerId));
  // opportunistic cleanup of expired sessions
  await db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, new Date()));
  return token;
}

export async function setSessionCookie(token: string) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 3600,
  });
}

export async function clearSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const db = await getDb();
    await db.delete(schema.sessions).where(eq(schema.sessions.token, token));
  }
  jar.delete(SESSION_COOKIE);
}

/** How often a manager's "last active" time is rewritten. */
export const SEEN_EVERY_MS = 10 * 60_000;

/** Note that this manager is using the app now; at most one write per SEEN_EVERY_MS. Never fails a request. */
export async function touchLastSeen(managerId: number, lastSeenAt: Date | null, now = new Date()): Promise<boolean> {
  if (lastSeenAt && now.getTime() - lastSeenAt.getTime() < SEEN_EVERY_MS) return false;
  try {
    const db = await getDb();
    await db.update(schema.managers).set({ lastSeenAt: now }).where(eq(schema.managers.id, managerId));
    return true;
  } catch {
    return false;
  }
}

export type ManagerSession = {
  id: number;
  email: string;
  name: string;
  locationIds: string[] | null; // null/[] = admin, all locations
};

export async function getManager(): Promise<ManagerSession | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const rows = await db
    .select({
      id: schema.managers.id,
      email: schema.managers.email,
      name: schema.managers.name,
      locationIds: schema.managers.locationIds,
      lastSeenAt: schema.managers.lastSeenAt,
      expiresAt: schema.sessions.expiresAt,
    })
    .from(schema.sessions)
    .innerJoin(schema.managers, eq(schema.sessions.managerId, schema.managers.id))
    .where(eq(schema.sessions.token, token))
    .limit(1);
  const row = rows[0];
  if (!row || row.expiresAt < new Date()) return null;
  await touchLastSeen(row.id, row.lastSeenAt);
  return { id: row.id, email: row.email, name: row.name, locationIds: row.locationIds ?? null };
}

/** Route-handler guard: returns the manager or throws a 401 Response. */
export async function requireManager(): Promise<ManagerSession> {
  const manager = await getManager();
  if (!manager) {
    throw Response.json({ error: "Not authenticated" }, { status: 401 });
  }
  return manager;
}

// ---- Location scoping ------------------------------------------------------

export function isAdmin(manager: ManagerSession): boolean {
  return !manager.locationIds || manager.locationIds.length === 0;
}

export function canAccessLocation(manager: ManagerSession, locationId: string): boolean {
  return isAdmin(manager) || manager.locationIds!.includes(locationId);
}

/** Throws 403 if the manager isn't scoped to this location. */
export function requireLocation(manager: ManagerSession, locationId: string): void {
  if (!canAccessLocation(manager, locationId)) {
    throw Response.json({ error: "You don't have access to this location" }, { status: 403 });
  }
}

/** Throws 403 unless the manager is an all-locations admin. */
export function requireAdmin(manager: ManagerSession): void {
  if (!isAdmin(manager)) {
    throw Response.json({ error: "Admin (all-locations) access required" }, { status: 403 });
  }
}

/**
 * Can this manager see this employee? Admins see everyone; scoped managers
 * see employees assigned to (or unrestricted across) their locations.
 */
export function canSeeEmployee(
  manager: ManagerSession,
  employeeLocationIds: string[] | null | undefined,
): boolean {
  if (isAdmin(manager)) return true;
  const assigned = employeeLocationIds ?? [];
  if (assigned.length === 0) return true; // unassigned in Square = could work anywhere
  return assigned.some((id) => manager.locationIds!.includes(id));
}

import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { createSession, setSessionCookie } from "@/lib/auth";
import { exchangeCode, googleConfigured, appUrl } from "@/lib/google";

/**
 * Google OAuth callback. Verifies state, exchanges the code, and signs the
 * manager in IF their email already exists in the managers table — no
 * just-in-time account creation (the manager row carries location scope).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const fail = (error: string) =>
    Response.redirect(appUrl(`/login?error=${error}`, req.url), 302);

  if (!googleConfigured()) return fail("google-not-configured");
  if (url.searchParams.get("error")) return fail("google-denied");

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const jar = await cookies();
  const expectedState = jar.get("gstate")?.value;
  jar.delete("gstate");
  if (!code || !state || !expectedState || state !== expectedState) {
    return fail("google-state-mismatch");
  }

  try {
    const identity = await exchangeCode(code, req.url);
    if (!identity.emailVerified) return fail("google-unverified-email");

    const allowedDomain = process.env.GOOGLE_ALLOWED_DOMAIN?.toLowerCase();
    if (allowedDomain && identity.hostedDomain?.toLowerCase() !== allowedDomain) {
      return fail("google-wrong-domain");
    }

    const db = await getDb();
    const [manager] = await db
      .select()
      .from(schema.managers)
      .where(eq(schema.managers.email, identity.email));
    if (!manager) return fail("not-invited");

    const token = await createSession(manager.id);
    await setSessionCookie(token);
    return Response.redirect(appUrl("/builder", req.url), 302);
  } catch (err) {
    console.error("[google-auth]", err);
    return fail("google-failed");
  }
}

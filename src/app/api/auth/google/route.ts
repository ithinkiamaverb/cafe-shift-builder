import { cookies } from "next/headers";
import { buildAuthUrl, googleConfigured, newState, appUrl } from "@/lib/google";

/** Kick off Google sign-in: set a CSRF state cookie, redirect to Google. */
export async function GET(req: Request) {
  if (!googleConfigured()) {
    return Response.redirect(appUrl("/login?error=google-not-configured", req.url), 302);
  }
  const state = newState();
  const jar = await cookies();
  jar.set("gstate", state, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 600, // 10 minutes to complete the Google flow
  });
  return Response.redirect(buildAuthUrl(req.url, state), 302);
}

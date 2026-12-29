/**
 * Google Workspace sign-in (OpenID Connect, no extra deps).
 *
 * Flow: /api/auth/google redirects to Google → callback exchanges the code at
 * Google's token endpoint (TLS, so the returned id_token payload is trusted
 * without local signature verification) → email matched against the managers
 * table. No just-in-time account creation: only invited managers get in, and
 * the manager row carries the location scope.
 *
 * Setup (one time, Google Cloud Console): create an OAuth 2.0 Client ID
 * (web application), add <APP_URL>/api/auth/google/callback as an authorized
 * redirect URI, put client id/secret in .env.
 */
import { randomBytes } from "node:crypto";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export function googleConfigured(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function appUrl(path: string, requestUrl: string): URL {
  const base = process.env.APP_URL?.replace(/\/$/, "") || new URL(requestUrl).origin;
  return new URL(path, base + "/");
}

export function redirectUri(requestUrl: string): string {
  const base = process.env.APP_URL?.replace(/\/$/, "") || new URL(requestUrl).origin;
  return `${base}/api/auth/google/callback`;
}

export function newState(): string {
  return randomBytes(16).toString("hex");
}

export function buildAuthUrl(requestUrl: string, state: string): string {
  const url = new URL(AUTH_URL);
  url.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!);
  url.searchParams.set("redirect_uri", redirectUri(requestUrl));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("prompt", "select_account");
  if (process.env.GOOGLE_ALLOWED_DOMAIN) {
    url.searchParams.set("hd", process.env.GOOGLE_ALLOWED_DOMAIN);
  }
  return url.toString();
}

export interface GoogleIdentity {
  email: string;
  emailVerified: boolean;
  name?: string;
  hostedDomain?: string;
}

export async function exchangeCode(code: string, requestUrl: string): Promise<GoogleIdentity> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(requestUrl),
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Google token exchange failed (${res.status}): ${detail.slice(0, 200)}`);
  }
  const { id_token } = (await res.json()) as { id_token?: string };
  if (!id_token) throw new Error("Google response had no id_token");

  const payload = JSON.parse(
    Buffer.from(id_token.split(".")[1], "base64url").toString("utf8"),
  ) as {
    aud?: string;
    exp?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    hd?: string;
  };

  if (payload.aud !== process.env.GOOGLE_CLIENT_ID) throw new Error("id_token audience mismatch");
  if (!payload.exp || payload.exp * 1000 < Date.now()) throw new Error("id_token expired");
  if (!payload.email) throw new Error("id_token missing email");

  return {
    email: payload.email.toLowerCase(),
    emailVerified: payload.email_verified ?? false,
    name: payload.name,
    hostedDomain: payload.hd,
  };
}

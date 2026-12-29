"use client";

import { useEffect, useState } from "react";
import { api } from "../ui/api";

const GOOGLE_ERRORS: Record<string, string> = {
  "google-not-configured":
    "Google sign-in isn't configured yet (GOOGLE_CLIENT_ID/SECRET missing in .env).",
  "google-denied": "Google sign-in was cancelled.",
  "google-state-mismatch": "Sign-in session expired — please try again.",
  "google-unverified-email": "Your Google account email isn't verified.",
  "google-wrong-domain": "Please use your company Google Workspace account.",
  "not-invited":
    "No manager account exists for that Google email. Ask an admin to add you in Settings first.",
  "google-failed": "Google sign-in failed — please try again.",
};

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("error");
    if (code) setError(GOOGLE_ERRORS[code] ?? "Sign-in failed.");
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { method: "POST", json: { email, password } });
      window.location.href = "/builder";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center">
      <form onSubmit={submit} className="card w-80 space-y-4 p-6">
        <div>
          <h1 className="text-lg font-bold">Shift Builder</h1>
          <p className="text-sm text-zinc-500">Manager sign in</p>
        </div>
        <label className="block">
          <span className="label">Email</span>
          <input
            className="input w-full"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
            required
          />
        </label>
        <label className="block">
          <span className="label">Password</span>
          <input
            className="input w-full"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button className="btn-primary w-full justify-center" disabled={busy}>
          {busy ? "Signing in..." : "Sign in"}
        </button>
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <span className="h-px flex-1 bg-zinc-200" />
          or
          <span className="h-px flex-1 bg-zinc-200" />
        </div>
        <a href="/api/auth/google" className="btn-secondary w-full justify-center">
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
            <path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.49 12c0-.73.13-1.44.35-2.1V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84z" />
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.16-3.16A11 11 0 0 0 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
          </svg>
          Sign in with Google
        </a>
        <p className="text-xs text-zinc-500">
          Google sign-in works for managers already added in Settings. No account? Ask an admin, or
          run <code>npm run manager:create</code> on the server.
        </p>
      </form>
    </main>
  );
}

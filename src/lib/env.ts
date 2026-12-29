/**
 * Minimal .env loader for CLI scripts and the worker (Next.js loads .env
 * itself; this is for tsx entrypoints). Import for side effect.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

try {
  const text = readFileSync(resolve(process.cwd(), ".env"), "utf8");
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, key, rawValue] = m;
    if (process.env[key] !== undefined) continue; // real env wins
    process.env[key] = rawValue.replace(/^["']|["']$/g, "");
  }
} catch {
  // no .env file — fine, rely on real environment
}

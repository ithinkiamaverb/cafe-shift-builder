/**
 * Background jobs for a real Square connection. The demo does not need this.
 *  - roster sync: hourly
 *  - pull shifts made in Square's own scheduler: hourly, this week and the next three
 *  - compare the app with Square: every 6 hours, report only
 */
import "@/lib/env";
import { runPull } from "@/lib/services/import-square";
import { runReconcile } from "@/lib/square/reconcile";
import { runSquareSync } from "@/lib/square/sync";
import { fullError } from "@/lib/sync-run";

const HOUR = 3_600_000;

function every(ms: number, label: string, job: () => Promise<unknown>, delayMs = 0) {
  const run = async () => {
    try {
      console.log(`[worker] ${label}: ok`, JSON.stringify(await job())?.slice(0, 400));
    } catch (err) {
      console.error(`[worker] ${label}: FAILED ${fullError(err)}`);
    }
  };
  setTimeout(() => {
    void run();
    setInterval(() => void run(), ms);
  }, delayMs);
}

every(HOUR, "square-sync", () => runSquareSync());
every(HOUR, "pull-from-square", () => runPull({ weeks: 4 }));
every(6 * HOUR, "reconcile", () => runReconcile(), HOUR / 2); // after a pull, so it reads fresh rows

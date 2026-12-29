/**
 * M0 acceptance: `npm run sync:square` populates the DB from Square.
 */
import "@/lib/env";
import { runSquareSync } from "@/lib/square/sync";

async function main() {
  console.log(`Syncing from Square (${process.env.SQUARE_ENV ?? "sandbox"})...`);
  const summary = await runSquareSync();
  console.log("Sync complete:");
  console.log(`  locations: ${summary.locations}`);
  console.log(`  jobs: ${summary.jobs}`);
  console.log(`  employees upserted: ${summary.employeesUpserted}`);
  console.log(`  new employees: ${summary.newEmployees.join(", ") || "none"}`);
  console.log(`  deactivated: ${summary.deactivated.join(", ") || "none"}`);
  console.log(`  wage rows updated: ${summary.wagesUpdated}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("Sync failed:", err.message ?? err);
  process.exit(1);
});

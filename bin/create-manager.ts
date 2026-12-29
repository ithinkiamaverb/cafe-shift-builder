import "@/lib/env";
import { randomBytes } from "node:crypto";
import { getDb, schema } from "@/db/client";
import { hashPassword } from "@/lib/auth";

async function main() {
  const [name, email, passwordArg] = process.argv.slice(2);
  if (!name || !email) {
    console.error('Usage: npm run manager:create -- "Name" email@example.com [password]');
    process.exit(1);
  }
  const password = passwordArg || randomBytes(9).toString("base64url");
  const db = await getDb();
  await db
    .insert(schema.managers)
    .values({ name, email: email.toLowerCase(), passwordHash: hashPassword(password) })
    .onConflictDoUpdate({
      target: schema.managers.email,
      set: { name, passwordHash: hashPassword(password) },
    });
  console.log(`Manager ${email} ready.`);
  if (!passwordArg) console.log(`Generated password: ${password}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

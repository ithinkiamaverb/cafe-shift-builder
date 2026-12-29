import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { createSession, setSessionCookie, verifyPassword } from "@/lib/auth";

export async function POST(req: Request) {
  const { email, password } = (await req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };
  if (!email || !password) {
    return Response.json({ error: "Email and password required" }, { status: 400 });
  }
  const db = await getDb();
  const [manager] = await db
    .select()
    .from(schema.managers)
    .where(eq(schema.managers.email, email.toLowerCase()));
  if (manager && !manager.passwordHash) {
    return Response.json(
      { error: "This account uses Google sign-in — use the Google button below" },
      { status: 401 },
    );
  }
  if (!manager || !verifyPassword(password, manager.passwordHash!)) {
    return Response.json({ error: "Invalid email or password" }, { status: 401 });
  }
  const token = await createSession(manager.id);
  await setSessionCookie(token);
  return Response.json({ ok: true, name: manager.name });
}

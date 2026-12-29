/**
 * Route-handler helper: auth guard + uniform error handling.
 * requireManager() throws a Response on 401; guard() turns thrown
 * Responses/Errors into JSON responses.
 */
import { requireManager, type ManagerSession } from "@/lib/auth";

type Handler<C> = (req: Request, ctx: C, manager: ManagerSession) => Promise<Response>;

export function guard<C = unknown>(handler: Handler<C>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const manager = await requireManager();
      return await handler(req, ctx, manager);
    } catch (err) {
      if (err instanceof Response) return err;
      console.error("[api]", req.method, new URL(req.url).pathname, err);
      const message = err instanceof Error ? err.message : "Internal error";
      return Response.json({ error: message }, { status: 500 });
    }
  };
}

/** Throws 403/404 unless the manager's location scope covers this employee. */
export async function requireEmployeeAccess(
  manager: ManagerSession,
  employeeId: string,
): Promise<void> {
  const { getDb, schema } = await import("@/db/client");
  const { eq } = await import("drizzle-orm");
  const { canSeeEmployee } = await import("@/lib/auth");
  const db = await getDb();
  const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, employeeId));
  if (!emp) throw Response.json({ error: "Employee not found" }, { status: 404 });
  if (!canSeeEmployee(manager, emp.assignedLocationIds)) {
    throw Response.json({ error: "You don't have access to this employee" }, { status: 403 });
  }
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
}

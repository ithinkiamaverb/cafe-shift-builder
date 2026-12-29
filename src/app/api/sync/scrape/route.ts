import { guard } from "@/lib/api";

/**
 * Square has no API for availability or time off. The original app read them from Square's
 * website on a schedule; that part is left out of this copy. Requests come from the demo data
 * and from the manual entry form, which uses the same tables.
 */
export const POST = guard(async () =>
  Response.json({ error: "Request sync is not part of this demo. Add a request with the form below." }, { status: 501 }),
);

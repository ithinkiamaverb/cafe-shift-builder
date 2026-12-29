/**
 * Fills an empty database with a made-up café group. Every name and number is invented.
 *   npm run seed:demo      then sign in as demo@example.com / demo
 *
 * Last three weeks and this week are published. Next week is a draft with gaps and a few
 * deliberate problems, so the warnings have something to say.
 */
import "@/lib/env";
import { getDb, schema } from "@/db/client";
import { hashPassword } from "@/lib/auth";
import { addDaysStr, localDayOfWeek, shiftSpan, utcToLocalDate, weekStartOf } from "@/lib/time";

const TZ = "America/Denver";
const HARBOR = "DEMO_HARBOR";
const MILL = "DEMO_MILL";

const JOBS = [
  { id: "DEMO_BARISTA", title: "Barista", color: "#0ea5e9" },
  { id: "DEMO_LEAD", title: "Shift Lead", color: "#8b5cf6" },
  { id: "DEMO_COOK", title: "Cook", color: "#f97316" },
];
const POSITIONS = [
  ["Register", "#10b981"],
  ["Barista", "#0ea5e9"],
  ["Mid", "#f59e0b"],
  ["Line", "#f97316"],
  ["Prep", "#84cc16"],
] as const;

type Slot = [label: string, position: string, start: string, end: string];
const CAFE_WEEKDAY: Slot[] = [
  ["Opening Register", "Register", "06:30", "13:00"],
  ["Opening Barista", "Barista", "06:30", "13:00"],
  ["Mid", "Mid", "09:30", "15:30"],
  ["Closing Register", "Register", "12:30", "19:00"],
  ["Closing Barista", "Barista", "12:30", "19:00"],
];
const CAFE_WEEKEND: Slot[] = [...CAFE_WEEKDAY, ["Second Mid", "Mid", "10:00", "16:00"]];
const KITCHEN: Slot[] = [
  ["Prep", "Prep", "06:00", "12:00"],
  ["Line", "Line", "07:00", "14:30"],
];
const MILL_ALL: Slot[] = [
  ["Opening Register", "Register", "07:00", "13:00"],
  ["Opening Barista", "Barista", "07:00", "13:00"],
  ["Closing Barista", "Barista", "12:30", "18:00"],
];

// name, job, hourly rate in cents, areas, positions
type Person = [string, string, number, Array<"cafe" | "kitchen" | "mill">, string[]];
const PEOPLE: Person[] = [
  ["Priya Nolan", "DEMO_LEAD", 1750, ["cafe"], ["Register", "Barista", "Mid"]],
  ["Owen Marsh", "DEMO_BARISTA", 1500, ["cafe"], ["Register", "Barista", "Mid"]],
  ["Nadia Ruiz", "DEMO_BARISTA", 1500, ["cafe", "mill"], ["Register", "Barista", "Mid"]],
  ["Theo Lund", "DEMO_BARISTA", 1450, ["cafe"], ["Register", "Mid"]],
  ["Felix Grant", "DEMO_BARISTA", 1450, ["cafe"], ["Register", "Barista", "Mid"]],
  ["Carla Ortiz", "DEMO_BARISTA", 1500, ["cafe"], ["Register", "Barista"]],
  ["Hugo Tran", "DEMO_LEAD", 1700, ["cafe"], ["Register", "Barista", "Mid"]],
  ["Mina Sato", "DEMO_BARISTA", 1450, ["cafe"], ["Register", "Mid"]],
  ["Bea Kowalski", "DEMO_BARISTA", 1400, ["cafe"], ["Barista", "Mid"]],
  ["Ravi Desai", "DEMO_BARISTA", 1450, ["cafe"], ["Barista", "Mid"]],
  ["Imani Brooks", "DEMO_COOK", 1800, ["kitchen"], ["Line", "Prep"]],
  ["Pavel Novak", "DEMO_COOK", 1750, ["kitchen"], ["Line", "Prep"]],
  ["June Park", "DEMO_COOK", 1650, ["kitchen"], ["Prep", "Line"]],
  ["Silas Webb", "DEMO_COOK", 1650, ["kitchen"], ["Prep"]],
  ["Tessa Quinn", "DEMO_LEAD", 1700, ["mill"], ["Register", "Barista"]],
  ["Omar Haddad", "DEMO_BARISTA", 1450, ["mill"], ["Register", "Barista"]],
  ["Greta Lind", "DEMO_BARISTA", 1450, ["mill"], ["Register", "Barista"]],
  ["Ola Berg", "DEMO_BARISTA", 1400, ["mill"], ["Register", "Barista"]],
  ["Mateo Cruz", "DEMO_BARISTA", 1450, ["mill"], ["Register", "Barista"]],
];
const idOf = (name: string) => `DEMO_${name.split(" ")[0].toUpperCase()}`;

async function main() {
  const db = await getDb();
  if ((await db.select().from(schema.locations)).length > 0) {
    console.log("This database already has data. Nothing was changed.");
    process.exit(0);
  }
  const now = new Date();
  const today = utcToLocalDate(now, TZ);
  const thisWeek = weekStartOf(today);

  await db.insert(schema.locations).values([
    { id: HARBOR, name: "Harbor Street", timezone: TZ, targetLaborPct: 28, syncedAt: now },
    { id: MILL, name: "Mill Road", timezone: TZ, targetLaborPct: 26, syncedAt: now },
  ]);
  await db.insert(schema.jobs).values(JOBS.map((j) => ({ ...j, syncedAt: now })));
  const areas = await db
    .insert(schema.workAreas)
    .values([
      { locationId: HARBOR, name: "Café", defaultSquareJobId: "DEMO_BARISTA", squareJobIds: ["DEMO_BARISTA", "DEMO_LEAD"], color: "#0ea5e9", sortOrder: 0 },
      { locationId: HARBOR, name: "Back of house", defaultSquareJobId: "DEMO_COOK", squareJobIds: ["DEMO_COOK"], color: "#f97316", sortOrder: 1 },
      { locationId: MILL, name: "All staff", defaultSquareJobId: "DEMO_BARISTA", squareJobIds: ["DEMO_BARISTA", "DEMO_LEAD"], color: "#10b981", sortOrder: 0 },
    ])
    .returning();
  const areaId = { cafe: areas[0].id, kitchen: areas[1].id, mill: areas[2].id };
  const positions = await db
    .insert(schema.positions)
    .values(POSITIONS.map(([name, color], i) => ({ name, color, sortOrder: i })))
    .returning();
  const posId = new Map(positions.map((p) => [p.name, p.id]));

  for (const [name, job, rate, where, skills] of PEOPLE) {
    const id = idOf(name);
    const [givenName, familyName] = name.split(" ");
    const locationIds = [...new Set(where.map((w) => (w === "mill" ? MILL : HARBOR)))];
    await db.insert(schema.employees).values({
      id, givenName, familyName, displayName: name, email: `${givenName.toLowerCase()}@example.com`,
      assignedLocationIds: locationIds, assignmentType: "EXPLICIT_LOCATIONS", needsTagging: false, syncedAt: now,
    });
    await db.insert(schema.employeeJobs).values({ employeeId: id, squareJobId: job, jobTitle: JOBS.find((j) => j.id === job)!.title, hourlyRateCents: rate });
    await db.insert(schema.employeeTags).values(where.map((w) => ({ employeeId: id, workAreaId: areaId[w] })));
    await db.insert(schema.employeePositions).values(skills.map((s) => ({ employeeId: id, positionId: posId.get(s)! })));
  }

  const slotRows: Record<string, Array<typeof schema.slots.$inferSelect>> = {};
  for (const [area, weekday, weekend] of [["cafe", CAFE_WEEKDAY, CAFE_WEEKEND], ["kitchen", KITCHEN, KITCHEN], ["mill", MILL_ALL, MILL_ALL]] as const) {
    for (const [dayType, list] of [["weekday", weekday], ["weekend", weekend]] as const) {
      slotRows[`${area}/${dayType}`] = await db
        .insert(schema.slots)
        .values(list.map(([label, position, startTime, endTime], i) => ({
          workAreaId: areaId[area], dayType, positionId: posId.get(position)!, label, startTime, endTime, sortOrder: i,
          squareJobId: area === "kitchen" ? "DEMO_COOK" : "DEMO_BARISTA",
        })))
        .returning();
    }
  }

  // Availability: a few people cannot work certain days.
  const cannot: Array<[string, number]> = [["Theo Lund", 2], ["Mina Sato", 0], ["Mina Sato", 6], ["Ola Berg", 1], ["June Park", 5], ["Bea Kowalski", 3]];
  await db.insert(schema.availability).values(
    PEOPLE.flatMap(([name]) =>
      [0, 1, 2, 3, 4, 5, 6]
        .filter((d) => !cannot.some(([n, day]) => n === name && day === d))
        .map((dayOfWeek) => ({ employeeId: idOf(name), dayOfWeek, type: "available" as const, source: "manual" as const, hash: `demo-av-${name}-${dayOfWeek}` })),
    ),
  );
  const nextWeek = addDaysStr(thisWeek, 7);
  const off = (name: string, from: number, to: number, status: "approved" | "pending", reason: string) => ({
    employeeId: idOf(name), startDate: addDaysStr(nextWeek, from), endDate: addDaysStr(nextWeek, to), status, reason, source: "manual" as const, hash: `demo-off-${name}`,
  });
  await db.insert(schema.timeOff).values([
    off("Owen Marsh", 3, 5, "approved", "Family visit"),
    off("Carla Ortiz", 4, 6, "pending", "Concert out of town"),
    off("Hugo Tran", 5, 6, "pending", "Moving apartments"),
    off("Pavel Novak", 1, 1, "approved", "Appointment"),
    off("Greta Lind", 8, 12, "pending", "Vacation"),
  ]);
  const outOn = (id: string, date: string, dow: number) =>
    cannot.some(([n, d]) => idOf(n) === id && d === dow) || (id === idOf("Owen Marsh") && date >= addDaysStr(nextWeek, 3) && date <= addDaysStr(nextWeek, 5)) || (id === idOf("Pavel Novak") && date === addDaysStr(nextWeek, 1));

  let square = 0;
  for (let w = -3; w <= 1; w++) {
    const weekStart = addDaysStr(thisWeek, w * 7);
    const draft = w === 1;
    const busy = new Set<string>(); // person + date
    for (const area of ["cafe", "kitchen", "mill"] as const) {
      const [sched] = await db.insert(schema.schedules).values({ locationId: area === "mill" ? MILL : HARBOR, workAreaId: areaId[area], weekStart }).returning();
      const crew = PEOPLE.filter((p) => p[3].includes(area));
      const load = new Map(crew.map((p) => [p[0], 0]));
      for (let d = 0; d < 7; d++) {
        const date = addDaysStr(weekStart, d);
        const dow = localDayOfWeek(shiftSpan(date, "12:00", "13:00", TZ).startAt, TZ);
        for (const slot of slotRows[`${area}/${dow === 0 || dow === 6 ? "weekend" : "weekday"}`]) {
          const position = positions.find((p) => p.id === slot.positionId)!.name;
          const pick = crew
            .filter((p) => p[4].includes(position) && !busy.has(p[0] + date) && !outOn(idOf(p[0]), date, dow) && load.get(p[0])! < 5)
            .sort((a, b) => load.get(a[0])! - load.get(b[0])! || ((a[0].charCodeAt(0) + d + w) % 7) - ((b[0].charCodeAt(0) + d + w) % 7))[0];
          // the draft still has gaps to fill
          const open = !pick || (draft && ((area === "cafe" && ((d === 3 && slot.label === "Closing Barista") || (d === 5 && slot.label === "Second Mid"))) || (area === "mill" && d === 6 && slot.label === "Closing Barista")));
          if (!open) {
            busy.add(pick[0] + date);
            load.set(pick[0], load.get(pick[0])! + 1);
          }
          await db.insert(schema.shifts).values({
            scheduleId: sched.id, employeeId: open ? null : idOf(pick[0]), squareJobId: open ? slot.squareJobId! : pick[1],
            ...shiftSpan(date, slot.startTime, slot.endTime, TZ), slotId: slot.id, note: slot.label, changedBy: "Demo Manager", changedAt: now,
            ...(draft ? { status: "draft" as const } : { status: "published" as const, squareShiftId: `DEMO-${++square}`, squareVersion: 2, publishedAt: now }),
          });
        }
      }
      if (draft && area === "cafe") {
        // Two mistakes for the app to catch: a shift on an approved day off, and one that runs overnight.
        await db.insert(schema.shifts).values([
          { scheduleId: sched.id, employeeId: idOf("Owen Marsh"), squareJobId: "DEMO_BARISTA", ...shiftSpan(addDaysStr(weekStart, 4), "10:00", "16:00", TZ), note: "Extra mid", changedBy: "Demo Manager", changedAt: now },
          { scheduleId: sched.id, employeeId: null, squareJobId: "DEMO_LEAD", ...shiftSpan(addDaysStr(weekStart, 6), "19:30", "13:30", TZ), note: "Lead", changedBy: "Demo Manager", changedAt: now },
        ]);
      }
    }
  }

  await db.insert(schema.dayNotes).values([{ locationId: HARBOR, date: addDaysStr(nextWeek, 5), note: "Street market outside, expect a rush" }] as never);
  await db.insert(schema.managers).values([
    { email: "demo@example.com", name: "Demo Manager", passwordHash: hashPassword("demo"), locationIds: null },
    { email: "mill@example.com", name: "Mill Road Manager", passwordHash: hashPassword("demo"), locationIds: [MILL] },
  ]);
  console.log(`Demo ready: 2 cafés, ${PEOPLE.length} people, 5 weeks of shifts. Sign in as demo@example.com / demo`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

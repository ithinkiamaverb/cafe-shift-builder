# Shift Builder

A schedule builder for a café group with more than one location. Managers build the week, see problems before staff do, and publish the finished schedule to their point of sale.

I run operations for a small coffee company with four locations. Our scheduling tools couldn't do two things we needed: schedule one part of a store at a time, and show who can work before a manager approves time off. So I designed this, directed the build with Claude Code, and put it in front of our managers in October 2026.

This is a cleaned-up copy. The cafés, people and numbers are made up.

![A week in the builder, with open shifts, time off and warnings](docs/week.png)

## Try it

You need Node 22. No accounts, tokens or database.

```bash
npm install
npm run demo
```

Open http://localhost:3000 and sign in as `demo@example.com` with the password `demo`. Go to next week: it's a draft with three gaps and a few planted mistakes.

## What it does

**Catches mistakes before staff see them.** Overtime across locations, too many days in a row, shifts on a day off, and shifts that run past midnight. That last one exists because someone once typed 7:30p for 7:30a and published an 18-hour shift. Most problems are warnings and don't block the manager. Booking one person into two shifts at once is blocked.

**Schedules by role.** Each area has a pattern, such as opening register, opening barista, mid and closer. The app shows which roles are still empty and can fill them with people who have the skill, are available and have the fewest hours.

![The same week by role](docs/roles.png)

**Shows who's left before you say yes.** A time-off request lists who else is off and which shift it would leave short.

![Time-off requests with coverage](docs/requests.png)

![Availability and coverage by day](docs/availability.png)

**Puts labor next to sales.** The builder compares each day's labor with recent sales while you work. Afterward, a report compares the plan with the hours people clocked.

![Planned hours against actual hours](docs/reports.png)

**Prints the day.** One sheet has the day's shifts, breaks, opening and closing tasks, deep cleaning, cash counts and fridge temperatures.

![Printed day sheet](docs/day-sheet.png)

**Keeps a record.** Every shift change saves who made it, when, and what it was before. Managers can be limited to their own locations.

## How publishing works

The point of sale (Square) is where staff see their shifts, so a half-finished publish is the worst outcome. The app:

1. Sends each shift, then publishes them in batches.
2. Reads every shift back and marks it published only if Square shows the same person, time and job.
3. Names any shift that failed, with the reason. The rest still go out.
4. Refuses to overwrite a shift someone changed in Square since the last sync.

In the demo, an in-memory stand-in plays the part of Square. The tests use the same one.

## What's inside

- **App:** Next.js, React and TypeScript
- **Database:** Postgres, or a built-in version for the demo
- **Tests:** `npm test` runs 288, covering warnings, publishing, coverage, daylight saving time and change history

| Where | What |
|---|---|
| `src/lib/guardrails` | The warnings |
| `src/lib/coverage.ts` | Who can work, by day and area |
| `src/lib/square/publish.ts` | Publishing and reading back |
| `src/lib/services` | Schedules, roles, auto-fill, sync |
| `bin/seed-demo.ts` | The made-up cafés |

## What's left out

Square has no official way to read staff availability or time-off requests. The original handles that separately, and that part isn't included here. In this copy, requests come from the demo data or a form.

Connecting a real Square account is possible with the settings in `.env.example`, but this copy has only been tested with the demo.

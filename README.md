# Shift Builder

Square tells staff when they work. This tells managers whether the schedule is any good before staff see it.

It's a planning layer for a café group with several locations. It pulls staff, availability, sales and hours into one screen, checks the week against all of it, fills the gaps, and publishes the finished schedule back to Square.

I run operations for a coffee company with four locations and more than 60 staff. We already had Square's scheduler. It records shifts well, but managers still had to work out for themselves who was qualified, who was left if they approved a day off, and whether the week made sense against sales. So I designed this, directed the build with Claude Code, and put it in front of our managers in October 2026.

This is a cleaned-up copy. The cafés, people and numbers are made up.

![A week in the builder, with open shifts, time off and warnings](docs/week.png)

## Try it

You need Node 22. No accounts, tokens or database.

```bash
npm install
npm run demo
```

Open http://localhost:3000 and sign in as `demo@example.com` with the password `demo`. Go to next week: it's a draft with three gaps and a few planted mistakes.

## What it adds to Square

Square Shifts is good at the parts staff touch. This handles the decisions managers make before that.

| The question | Square Shifts | Shift Builder |
|---|---|---|
| **Is every role covered?** | Shifts have a job title and time | Each area has a pattern (opening register, closing barista) and shows what's still empty |
| **Who can fill this gap?** | Shows a note if the person you pick is unavailable | Ranks people by skill, availability, time off and hours, or fills every gap at once |
| **Can I approve this day off?** | Tells you if someone else already has approved time off then | Names who else is off, the shift it leaves short, and how many people could still cover it |
| **How deep is our bench this week?** | Shows each person's availability | Counts people available against people needed, by area and day |
| **Is anyone overworked?** | Overtime alerts | Overtime while you plan, across all locations, plus long runs of days in a row |
| **Did I make a typo?** | Not in Square's guides | Flags shifts over 12 hours or past midnight |
| **Can we afford this week?** | Labor cost and labor-versus-sales reports | Labor against expected sales on each day, while you build |
| **Did the plan hold up?** | Timecards and labor reports | Planned against actual hours and cost, by day and person |
| **Can the kitchen publish before the café?** | Filters by job title; its guide publishes the schedule as a whole | Each area is built and published separately |
| **Did it really go out?** | Publishes | Reads every shift back, and names any that didn't go through |
| **Who changed this shift?** | Not in Square's guides | Who, when, and what it was before |
| **What does today look like on paper?** | Prints the schedule | Prints the day: shifts, breaks, tasks, deep cleaning, cash and fridge checks |

**What Square still does better, so I left it there:** clocking in, shift swaps, staff notifications, tips and payroll. Staff never open this app. They keep using the one they know.

The Square column comes from its [features page](https://squareup.com/us/en/staff/shifts/features) and its guides to [schedules](https://squareup.com/help/us/en/article/7155-scheduling-with-team-management) and [requests](https://squareup.com/help/us/en/article/8388-manage-schedule-requests), read in December 2026. "Not in Square's guides" means I didn't find it there, not that it's impossible.

## A closer look

**Catches mistakes before staff see them.** It checks for overtime across locations, too many days in a row, shifts on a day off, and shifts that run past midnight. That last check exists because someone once typed 7:30p for 7:30a and published an 18-hour shift. Most problems are warnings and don't block the manager. Booking one person into two shifts at once is blocked.

**Schedules by role.** Each area has a pattern, such as opening register, opening barista, mid and closer. The app shows which roles are still empty and can fill them with people who have the skill, are available and have the fewest hours.

![The same week by role](docs/roles.png)

**Shows who's left before you say yes.** A time-off request lists who else is off and which shift it would leave short.

![Time-off requests with coverage](docs/requests.png)

![Availability and coverage by day](docs/availability.png)

**Puts labor next to sales.** The builder shows each day's labor as a share of expected sales, next to a five-week average of actual hours. Afterward, a report compares the plan with the hours people clocked.

![Planned hours against actual hours](docs/reports.png)

**Prints the day.** One sheet has the day's shifts, breaks, opening and closing tasks, deep cleaning, cash counts and fridge temperatures.

![Printed day sheet](docs/day-sheet.png)

**Handles more than one location.** Someone can work at two cafés, and their hours, conflicts and overtime follow them. Each manager can be limited to their own location.

**Saves repeat work.** Copy last week, start from a template, or generate the week from the role pattern. Copying won't double-book anyone, and it lists every conflict it finds.

**Keeps a record.** Every shift change saves who made it, when, and what it was before.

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

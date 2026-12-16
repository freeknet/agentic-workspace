# Agentic Calendar

Calendar and Tasks in one app, made to sit next to [Mail](../mail) and
[Drive](../drive). Each person's calendars, events, task lists and tasks live
in their own Durable Object (SQLite), named after their Access email, and the
whole app is behind Cloudflare Access. No R2, KV or D1.

## Features

- **Calendar** modelled on Google Calendar: Day, Week, Month and Schedule
  views; a mini month in the sidebar; several calendars, each with a colour,
  that can be shown or hidden; light, dark or system theme; works on phones.
- **Create** by clicking a time slot, dragging across a range, or the Create
  button. **Drag** an event to move it (to another day too) and drag its
  bottom edge to resize it.
- **Repeating events**: daily, weekly (on chosen weekdays), monthly (on the
  day, or the nth / last weekday), yearly, every weekday, every N days / weeks
  / months / years, ending never, on a date or after N times. Changes and
  deletions ask whether they apply to this event, this and following, or all.
- Timed events show in the browser's time zone and keep their wall-clock time
  across daylight-saving changes; all-day events are calendar days.
- **Import and export .ics** per calendar (from a calendar's ⋮ menu), to move
  in from Google Calendar or Outlook. Re-importing the same file updates the
  events instead of duplicating them. Repeat rules beyond the list above are
  imported as their first occurrence, and the import says how many.
- **Search** event titles, places and descriptions.
- **Tasks** modelled on Google Tasks: lists side by side (or one at a time),
  add on top, drag to reorder, star, notes, due dates (Today / Tomorrow /
  any day, overdue in red), completed tasks folded away, move between lists,
  clear completed. Tasks with a due date appear on the calendar, where they
  can be ticked off.
- Undo in the snackbar for saves, moves, deletions and ticking off tasks.
- **Keyboard:** `c` create, `t` today, `j`/`k` next/previous, `d`/`w`/`m`/`a`
  views, `/` search, `g c` / `g t` calendar / tasks, `?` all shortcuts.
- Settings (in this browser): accent colour, density, text size, default
  view, week start, weekends, 24-hour clock, default event length, tasks on
  the calendar.

Not yet: reminders and notifications, inviting other people, subscribing to
another calendar by URL, and sharing a calendar with another account.

## Free-tier limits

| Thing | Limit | Where it comes from |
|---|---|---|
| Storage | 5 GB in total across Durable Objects | Workers Free (SQLite DOs) |
| One .ics import | 5 MB and 5,000 events (`shared/types.ts`) | This app |
| One event query | 400 days | This app |
| Calendars / task lists | 50 each per person | This app |

## Setup

1. `npm ci` at the repo root, then run the rest from `apps/calendar`
2. Zero Trust → Access → Applications: a self-hosted app for
   `calendar.<your domain>` with an allow policy for your email; put its
   **Application Audience (AUD) tag** in `POLICY_AUD` in `wrangler.local.jsonc`
   (copy `wrangler.local.example.jsonc`; it's git-ignored). As with Drive, keep
   it a separate Access app: the team session already means one sign-in covers
   every app.
3. Set `MAIL_URL`, `DRIVE_URL`, `ADMIN_URL` and the `routes` pattern in
   `wrangler.local.jsonc` to your hosts, and `CALENDAR_URL` in the other apps'
   `wrangler.local.jsonc` so their apps launchers show Calendar.
4. `npm run deploy`

## Development

```bash
npm run dev        # Access is skipped in dev; everything belongs to dev@local
npm test           # Workers runtime tests (vitest + @cloudflare/vitest-plugin)
npm run typecheck
```

From the repo root: `npm run dev -w apps/calendar -- --port 5178 --strictPort`.

## How it's built

- `workers/app.ts`: Access JWT check, then the Hono API (`workers/api.ts`) and
  the React Router app. `CALENDAR_USERS` limits who may open Calendar at all.
- `workers/calendar-do.ts`: `CalendarDO`, one per person, with its own
  `_migrations` table. Append new migrations; never edit one.
- `shared/recurrence.ts`: the repeat rules (an RRULE subset) and their
  expansion. The Worker stores a series once with the time its last
  occurrence ends, so a date-range query finds it; the browser expands it in
  its own time zone.
- `shared/ics.ts`: iCalendar reading and writing.

## Security notes

- Every request needs a valid Access JWT for a person (service tokens are
  refused). Nothing is public.
- Each person's data is in a Durable Object named after their Access email, so
  one account can't reach another's: there is no shared table to filter.
- Writes must come from the app's own origin (CSRF guard), and no other site
  may frame it.

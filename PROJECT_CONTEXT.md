# Project context

Shared household dashboard for Zac and his wife. Production: https://home-dashboard-ebon.vercel.app

Grok (Home) and Claude both work in this repo. Before starting, fetch and branch from the latest `main`. When a change lands, update this file in the same PR so the next person does not work from a stale picture. `README.md` is still the create-next-app stub. This file is the handoff.

## Stack

- Next.js 16 App Router, plain JavaScript (no TypeScript), Tailwind 4
- Supabase via `@supabase/supabase-js` and `@supabase/ssr`
- Browser client: `lib/supabase/client.js`. Server client: `lib/supabase/server.js`
- Session refresh lives in `proxy.js` (Next.js 16 proxy, not `middleware.js`). The dashboard layout sends anonymous visitors to `/login`
- Auth is email and password. Do not replace that with Google sign-in. Google Calendar is a separate server-side connection for each person
- Existing public env vars, already set on Vercel: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- Google Calendar adds three server-only env vars, listed in the Google Calendar section. Do not prefix them with `NEXT_PUBLIC_` and do not add any others unless asked
- Household "today" on the server overview uses `America/Chicago` (`DEFAULT_TZ` in `lib/dateUtils.js`). Client pages use the browser timezone through `app/hooks/useTimezone.js`
- There is no `household_id`. Both logged-in users are the household. Authenticated reads are shared
- Theme is per user: Light, Dark, or System, stored on `user_preferences`. `app/layout.js` puts `class="dark"` on `<html>` for that signed-in user only. A cookie (`hd-theme`, `hd-theme-user`, `hd-resolved`) is just a paint cache and is ignored when it belongs to the other account. Sign-out clears it. Do not bring back the old `prefers-color-scheme` block in `app/globals.css`; System mode adds the class from the device instead

## Deploy

Vercel deploys production from `main`. Do not push schema-dependent work straight to `main`. Open a pull request so Vercel can build a preview while the new tables are still missing. After Zac runs the SQL and the PR is merged, production updates from `main`.

The UI must keep working when a new table does not exist yet. `lib/dbErrors.js` detects a missing relation, and `app/components/QueryState.js` shows a setup message instead of crashing the page.

## Schema

`supabase/schema.sql` is the full picture for a fresh database. Do not paste that whole file into a database that already has data. Policies there are not written to be re-run.

Incremental changes go in `supabase/migrations/<date>_<name>.sql` and must also be copied into `supabase/schema.sql`. Migrations should be idempotent where practical (`create table if not exists`, `drop policy if exists`, `create index if not exists`).

Migrations Zac runs by hand, in order, if they are not already applied:

1. `supabase/migrations/20261117_new_tabs.sql` — shopping, meals, maintenance, projects, date nights
2. `supabase/migrations/20261118_account_preferences.sql` — profile name columns, profile insert/update policies, and per-user preferences
3. `supabase/migrations/20261120_google_calendar.sql` — per-person Google connections, calendar choices, and event link columns. `20261118_google_calendar.sql` was never applied and is not in this repo. Do not run that old file
4. `supabase/migrations/20261129_shopping_categories.sql` — grocery aisle on each shopping item. Run this after the shopping table from step 1 exists
5. `supabase/migrations/20261203_inbox_messages.sql` — notes table, its four policies, grants, indexes, and realtime. The live database already has the table. Running this file again does not delete notes
6. `supabase/migrations/20261206_agreement_pdfs.sql` — `pdf_path` and `pdf_filename` on `agreements`, the private `agreements` storage bucket, and storage policies. Running this file again does not delete agreements or PDFs
7. `supabase/migrations/20261206_agreement_terms_history.sql` — append-only `agreement_history`, `pdf_bytes`, and the trigger that records every change. Run this after step 6. Running it again does not delete agreements, files, or history
8. `supabase/migrations/20261207_shopping_item_links.sql` — optional product link on each shopping item. Run this after the shopping table exists. Running it again does not change items you already saved

Account migration:

`supabase/migrations/20261118_account_preferences.sql`

Zac runs it by hand:

1. Open the Supabase project that backs the Vercel app.
2. Go to SQL Editor and start a new query.
3. Paste the entire file `supabase/migrations/20261118_account_preferences.sql`.
4. Run it once. It is safe to run again.
5. Confirm `profiles` has `first_name`, `last_name`, and `avatar_url`.
6. Confirm `user_preferences` exists, RLS is on, and the policies are select/insert/update for `auth.uid() = id` only.
7. Confirm both accounts have a `profiles` row and a `user_preferences` row. The migration backfills them from `auth.users`.
8. Refresh the dashboard and open Account. Until this SQL has been run, profile and preference saves show the Supabase error plus the name of this file. Email and password changes do not need the new table.

Google Calendar migration:

`supabase/migrations/20261120_google_calendar.sql`

Zac runs it by hand:

1. Open the Supabase project that backs the Vercel app.
2. Go to SQL Editor and start a new query.
3. Paste the entire file `supabase/migrations/20261120_google_calendar.sql`.
4. Run it once. It is safe to run again.
5. Confirm `google_connections` and `google_calendars` exist, and that `calendar_events` has `google_calendar_id`, `google_event_id`, and `origin`.
6. Confirm the unique index is `calendar_events_google_identity_key` on `(google_calendar_id, google_event_id)`.
7. Do not add `google_connections` to realtime. It holds encrypted tokens.
8. Refresh Calendar. Until this SQL has been run, Google shows a setup message and household events still load.

Shopping aisle migration:

`supabase/migrations/20261129_shopping_categories.sql`

Zac runs it by hand, after the shopping table from `20261117_new_tabs.sql` already exists:

1. Open the Supabase project that backs the Vercel app.
2. Go to SQL Editor and start a new query.
3. Paste the entire file `supabase/migrations/20261129_shopping_categories.sql`.
4. Run it once. It is safe to run again. A second run does not change an aisle you already fixed.
5. Confirm `shopping_items` has `category`, the default is `Other`, and the check is `shopping_items_category_check`.
6. Confirm an existing row named `Milk` or `Eggs` moved to `Dairy & Eggs` when it did not already have an aisle. Other existing names that the list does not recognize stay `Other`.
7. Refresh Shopping. Until this SQL has been run, the list still adds, checks, and clears items, and the page says the aisle update has not been run.

Inbox migration:

`supabase/migrations/20261203_inbox_messages.sql`

Zac runs it by hand. The live project already has `inbox_messages` (created directly, with the same columns). This file is safe to run on that database: the table is created only if it is missing, existing notes are not updated or deleted, and the four policies are replaced.

1. Open the Supabase project that backs the Vercel app.
2. Go to SQL Editor and start a new query.
3. Paste the entire file `supabase/migrations/20261203_inbox_messages.sql`.
4. Run it once. It is safe to run again.
5. Confirm `inbox_messages` exists and RLS is on. Select is for the sender or the recipient. Insert requires `auth.uid() = from_user_id`. Update is the recipient only, and the recipient stays the recipient. Delete is the sender only.
6. Confirm `authenticated` can select, insert, update, and delete. Confirm indexes `inbox_messages_from_user_id_idx` and `inbox_messages_to_user_id_idx`.
7. Confirm `inbox_messages` is in the `supabase_realtime` publication. The migration adds it when that publication exists and the table is not already a member.
8. Refresh the dashboard. A note that fails to save stays on the form with a plain message. A note that saves shows up for the recipient without a manual refresh. The sender sees it under Sent on the Inbox page, and the Overview popup says who it was sent to.

Agreement PDF migration:

`supabase/migrations/20261206_agreement_pdfs.sql`

Zac runs it by hand if it is not already on the live project. It was applied to the live project on December 6, 2026. Running it again does not delete agreements or files.

1. Open the Supabase project that backs the Vercel app.
2. Go to SQL Editor and start a new query.
3. Paste the entire file `supabase/migrations/20261206_agreement_pdfs.sql`.
4. Run it once. It is safe to run again. A second run does not delete agreements or files.
5. Confirm `agreements` has `pdf_path` and `pdf_filename`. Existing rows keep their text, and both PDF columns are null until a file is attached.
6. Confirm the private Storage bucket `agreements` exists, is not public, allows only `application/pdf`, and limits files to 20 MB.
7. Confirm storage policies on `storage.objects` for that bucket: select, insert, update, and delete for `authenticated`. Update has both a using check and a with check, so a PDF can be replaced.
8. Confirm the author can update their own agreement, and that they still cannot approve or deny it. The partner can still approve or deny.
9. Refresh Agreements. Until this SQL has been run, agreements already saved still open, and attaching a PDF stays on the form with the name of this file.

Agreement history migration:

`supabase/migrations/20261206_agreement_terms_history.sql`

Run this after the PDF migration. It was applied to the live project on December 6, 2026. Running it again does not delete agreements, files, or history.

1. Open the Supabase project that backs the Vercel app.
2. Go to SQL Editor and start a new query.
3. Paste the entire file `supabase/migrations/20261206_agreement_terms_history.sql`.
4. Run it once. It is safe to run again. A second run does not add a duplicate created row.
5. Confirm `agreement_history` exists, RLS is on, and signed-in users can only select. There is no update or delete policy.
6. Confirm each existing agreement has one `created` history row. The title is in `details`. Deleting an agreement later does not delete that history.
7. Confirm `agreements` has `pdf_bytes`. Replacing a PDF still deletes the previous file. History keeps the old and new file names and sizes.
8. Confirm editing an approved agreement sets it back to pending. The author still cannot approve their own.
9. Refresh Agreements. Until this SQL has been run, agreements still open, and the page says change history is not set up yet.

Shopping link migration:

`supabase/migrations/20261207_shopping_item_links.sql`

It was applied to the live project on December 7, 2026. Running it again does not change names, aisles, or a link already saved.

1. Open the Supabase project that backs the Vercel app.
2. Go to SQL Editor and start a new query.
3. Paste the entire file `supabase/migrations/20261207_shopping_item_links.sql`.
4. Run it once. It is safe to run again.
5. Confirm `shopping_items` has `url`. Existing rows keep a null link until someone adds one.
6. Confirm the check is `shopping_items_url_check`. A link must be http or https. An empty link is null.
7. Refresh Shopping. An item with a link shows the name and the site, such as amazon.com, and opens in a new tab. The long address stays hidden. Until this SQL has been run, the list still adds, checks, and clears items, and the page says product links are not set up yet.

Current migration for the household tabs:

`supabase/migrations/20261117_new_tabs.sql`

Zac runs it by hand:

1. Open the Supabase project that backs the Vercel app.
2. Go to SQL Editor and start a new query.
3. Paste the entire file `supabase/migrations/20261117_new_tabs.sql`.
4. Run it once. It is safe to run again.
5. Confirm these tables exist: `shopping_items`, `meals`, `maintenance_tasks`, `house_projects`, `date_nights`.
6. Confirm `shopping_items` is in the `supabase_realtime` publication. The migration adds it when that publication exists.
7. Refresh the dashboard. Until this SQL has been run, the new tabs show a setup message and Overview still loads.

### Tables

| Table | Used by | Notes |
| --- | --- | --- |
| `profiles` | Account | Names and avatar. Any signed-in user can read them. Insert and update are own-row only (`auth.uid() = id`, update also has `with check`) |
| `user_preferences` | Account | One row per user: `theme` (`light`, `dark`, `system`) and `default_tab`. Select, insert, and update are own-row only. The other person cannot read this row |
| `calendar_events` | Calendar | Shared events. `origin = dashboard` was created in Home and stays if Google is disconnected. `origin = google` was copied from Google and is removed when nobody still syncs that calendar. A linked row is unique on `(google_calendar_id, google_event_id)`, so With Baby selected by both people is stored once. The browser can insert and update ordinary fields on events that person created, and only when `google_event_id` is null. Google link columns are written by server routes |
| `budget_items` | Budget | Manual income and expenses |
| `agreements` | Agreements | Title, short description (`content`), and an optional current PDF (`pdf_path`, `pdf_filename`, `pdf_bytes`). Either person can edit the terms. Only the partner can approve or deny. Editing an approved agreement sends it back to pending. Delete stays with the author. Replacing a PDF deletes the previous file |
| `agreement_history` | Agreements | Append-only log written by a trigger: created, edited, pdf added, replaced, or removed, approved, denied, deleted. Signed-in users can read it. They cannot update or delete it. No foreign key, so deleting an agreement keeps the log and the title in `details` |
| `cleaning_tasks` | Cleaning | Recurring. Delete is limited to the creator |
| `inbox_messages` | Inbox | Notes between the two of you. Realtime. Sender and recipient can read. Insert requires `from_user_id = auth.uid()`. Only the recipient can archive, and that update cannot change who the note is for. Indexes on `from_user_id` and `to_user_id` |
| `shopping_items` | Shopping | Realtime. Optional quantity, store, and product link (`url`). `category` is the grocery aisle (Produce through Pet, or Other), not the store. `url` is null or an http(s) address (`shopping_items_url_check`). The page shows the item name and the site, not the long address |
| `meals` | Meals | One row per date and slot. Ingredients are jsonb |
| `maintenance_tasks` | Maintenance | Separate from cleaning. `next_due` is stored |
| `house_projects` | Projects | Backlog, not a today list |
| `date_nights` | Date nights | Ideas until `done_on` is set |
| `google_connections` | Calendar | One row per user (`user_id`). Encrypted refresh and access tokens. RLS: select and delete own row only. Token columns are not granted to `authenticated`. Server routes use the service role |
| `google_calendars` | Calendar | Calendars listed from that person's Google account. `selected` is the sync toggle. RLS: select and update own rows. `authenticated` can update only `selected` and `updated_at`. Deleting the connection cascades these rows |

New tables enable RLS. Any signed-in user can select, update, and delete. Inserts must set `created_by` to `auth.uid()`. Delete is shared on these new tables so either person can clear a shopping item or edit a row the other created. That is wider than `cleaning_tasks`, which only lets the creator delete.

## Tabs

| Tab | Route | State |
| --- | --- | --- |
| Overview | `/dashboard` | Greeting, week events, month net, cleaning overdue, proposals. Also tonight's dinner, unchecked shopping count, and maintenance that is overdue or due within 14 days. Opening Overview syncs Google unless that already happened in the last minute, then labels upcoming events with their calendar color |
| Calendar | `/dashboard/calendar` | Google Calendar-style month, week, day, and schedule views. Defaults to month and remembers the last view on this browser. Home-only events still work with no Google setup. After a person connects, they choose calendars and events sync both ways |
| Meals | `/dashboard/meals` | Monday–Sunday. Dinner is always shown. Breakfast and lunch are optional. A meal can send its ingredients to the shopping list. Those ingredients get an aisle, and an unchecked item with the same name is not added again |
| Shopping | `/dashboard/shopping` | Shared list with Realtime, check off, edit, clear checked. Add one item, or paste and dictate many. Unchecked items are grouped by aisle in store-walk order. The aisle can be changed on the preview and on each item. A product link can be pasted on the add form, on the edit form, or with the link button. The item name opens it in a new tab, with a small external-link icon and the site name. Clicking the name does not check the item off. Removing the link clears it |
| Date nights | `/dashboard/date-nights` | Ideas with category and cost. Pick one at random. Mark done with a date |
| Budget | `/dashboard/budget` | Manual. Leave this alone until the finance work below is explicitly started |
| Cleaning | `/dashboard/cleaning` | Recurring chores |
| Maintenance | `/dashboard/maintenance` | HVAC, detectors, oil changes, and similar. Frequencies: weekly, monthly, quarterly, semiannual, yearly, or a custom number of days. Marking done sets last done to today and recalculates next due. Optional assignee and notes. Overdue rows are highlighted |
| Projects | `/dashboard/projects` | Status idea / planned / in progress / done, plus priority, optional target date, and notes |
| Agreements | `/dashboard/agreements` | Cards show the title, short description, a PDF badge, and when it last changed. Edited and PDF replaced badges show after a change, until someone approves again. Opening one shows the text, the current PDF, and a history timeline in Central time. Old PDF files are not kept |
| Documents | `/dashboard/documents` | Placeholder |
| Contacts | `/dashboard/home-contacts` | Placeholder |
| Inbox | Overview popup, `/dashboard/inbox` | Notes between the two accounts. Overview lists notes addressed to you, and after a successful send it says who it went to. The Inbox page has Inbox and Sent, and switches to Sent after a successful letter. Both update live, the same way the shopping list does. A failed send stays on the form and says so in plain language. Until `20261203_inbox_messages.sql` has been run, Notes says it is not set up yet |
| Profile | `/dashboard/profile` | Account. Own display name, first and last name, avatar, email (confirmation email via `supabase.auth.updateUser`), password with a confirm field, theme, and default landing tab. The other person's name is listed and is read only. The same Google Calendar card as Calendar is here, for this login only. Sidebar and the mobile header have the same theme control |

Nav lives in `app/components/SidebarNav.js` and `app/components/MobileTabNav.js`.

## Google Calendar

Each signed-in person connects their own Google account. Zac and Sarah do this separately, from Calendar or Account. Login stays email and password.

Zac's shared calendar to turn on, along with the personal calendars he wants, is With Baby:

`l1662ekg9q175mvofks89hs12c@group.calendar.google.com`

The first time a calendar is seen, Home turns on calendars that person owns, their primary calendar, and With Baby when Google shares it with that account. Holiday and birthday feeds stay off until someone checks them. Either person can change their own checkboxes later.

If both people select the same Google calendar, sync keeps a single `calendar_events` row for each `(google_calendar_id, google_event_id)`. The household calendar shows that event once, with the calendar color and name. A second personal calendar with its own copy is a different calendar id, so it stays separate.

Creating, editing, or deleting a Google-linked event goes through `app/api/calendar/events` and is written back to Google with `sendUpdates=none`. The write uses a connected account that can edit that calendar, preferring the person who clicked. Events with no Google id still save through the browser Supabase client, and only the creator can edit or delete those. Disconnecting removes that person's tokens and drops Google-copied events that nobody else still syncs. Events created in Home stay.

Opening Calendar or Overview syncs selected calendars. A sync in the last minute is skipped unless someone presses Sync now. The window is the past year through about 18 months ahead. Google events that disappear inside that window are removed here. Older linked rows outside the window are left alone.

The Calendar screen is a grid, not a list. The toolbar has Create, Today, previous and next, the current month or day, and Month / Week / Day / Schedule. Week and day use a Sunday–Saturday hourly grid with an all-day row, overlapping events side by side, and a red line on today. Month cells show color-coded pills and a `+ more` list. Schedule is a compact agenda. Clicking an empty day or hour opens the event form with that date and time. Clicking an event opens details with Edit and Delete. Google-backed edits and deletes still go through `app/api/calendar/events`.

A collapsible sidebar (a drawer on a phone) has a mini month, color checkboxes that only hide calendars in this browser, and Sync now. Manage Google calendars opens the same connect, calendar-choice, import, and disconnect card used on Account. Hiding a calendar does not change `google_calendars.selected` and does not disconnect Google. There is no location column; details show the stored notes.

If `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, or `SUPABASE_SERVICE_ROLE_KEY` is missing, or the migration has not been run, Calendar keeps working and the card explains that in plain language. It does not list the variable names.

Code:

- OAuth, Calendar API, and sync live in `lib/google/` and `app/api/google/*`.
- Redirect URI is `${origin}/api/google/callback`. Google will accept only these two, with no trailing slash:
  - `https://home-dashboard-ebon.vercel.app/api/google/callback`
  - `http://localhost:3000/api/google/callback`
- Other hosts, including Vercel preview URLs, can use a connection made on the home site but cannot start OAuth.
- Scopes requested, space-separated: `openid`, `email`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly`, `https://www.googleapis.com/auth/calendar.events`.

### Env vars for Vercel Production and Preview

Add all three. Then redeploy so the running app picks them up. Leave the existing Supabase URL and anon key as they are.

| Name | Where the value comes from |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Google Cloud OAuth client |
| `GOOGLE_CLIENT_SECRET` | That same OAuth client. Rotating it means each person connects again, because tokens are encrypted with it |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → `service_role` secret |

There is no `GOOGLE_CALENDAR_ID`. Calendar choice is stored per user in `google_calendars`.

`SUPABASE_SERVICE_ROLE_KEY` stays server-only. Never put it in client code, never prefix it with `NEXT_PUBLIC_`, and never paste it into the browser. The anon key cannot read token columns.

### Database

Run `supabase/migrations/20261120_google_calendar.sql` in the Supabase SQL Editor before connecting. If Calendar still says the database needs an update after a successful run, wait a few seconds and refresh.

### Create the Google OAuth client

Do this while signed in to Google as zachj8@gmail.com, unless Sarah is creating the Cloud project. Either Google account can be the Cloud owner. Each person still connects their own account inside Home.

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project named `Home Dashboard`, or open the existing one.
3. Open **APIs & Services → Library**, search for **Google Calendar API**, and enable it.
4. Open **APIs & Services → OAuth consent screen** (Google’s newer label is **Google Auth Platform**).
5. If asked for a user type, choose **External**. Set the app name to `Home Dashboard`, and set the user support email and developer contact to zachj8@gmail.com.
6. Leave the publishing status on **Testing** until you are ready to publish.
7. Add test users: `zachj8@gmail.com` and `beyondthepoolofstars@gmail.com`.
8. Add the scopes `openid`, `email`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly`, and `https://www.googleapis.com/auth/calendar.events`.
9. Open **APIs & Services → Credentials → Create credentials → OAuth client ID**.
10. Choose **Web application**. Name it `Home Dashboard`.
11. Leave **Authorized JavaScript origins** empty. This app uses a server redirect, not a browser token.
12. Under **Authorized redirect URIs**, add these two values exactly, with no trailing slash:
    - `https://home-dashboard-ebon.vercel.app/api/google/callback`
    - `http://localhost:3000/api/google/callback`
13. Create the client and copy the client id and client secret into the Vercel env vars above.

### Testing mode expires after 7 days

While the consent screen stays in **Testing**, Google expires the refresh token 7 days after consent. Home then asks that person to reconnect. That is expected. Publish the app, then reconnect, to stop the 7-day expiry. Publishing does not by itself remove Google’s unverified-app warning. Calendar access is a sensitive scope. For this household, continue past the warning. The unverified-app user cap does not matter for two people.

## Planned next work

1. **Deferred:** finance, Plaid, and a Rocket Money CSV history import. Do not start these until someone explicitly asks. Budget stays manual. Google Calendar sync is in place.

## While you are in the code

- Match the existing iOS-style UI: white cards, `#007AFF`, `#1C1C1E`, rounded-2xl, the shared `card` shadow. Dark mode recolors those utilities from `app/globals.css` under `html.dark`. New UI should keep using that palette so it follows the class.
- Account saves must surface `error.message` from Supabase. Do not show a success state when the write returns an error or zero rows.
- Keep commits small. One tab or one concern is enough.
- Read `node_modules/next/dist/docs/` before changing framework APIs. This Next.js version differs from older App Router habits, including `proxy.js` instead of `middleware.js`.
- After you change tabs, schema, deploy steps, or the plan, update this file before you open or finish the pull request.

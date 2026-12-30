# Kotasa — project memory for Claude Code

@AGENTS.md

## Who and how
- Owner: Kavi (Kavishka Dinajara), Associate Software Engineer in Sri Lanka. Builds this for his own office.
- Credit: "Developed by Vimmik" (Kavi's small company, https://github.com/vimmik). Set in `BRAND.developer`
  (lib/brand.ts, logo `public/brand/vimmik.png`, 96px), shown by `<DevelopedBy />` on auth screens, Account and the public bill; also in metadata + package.json.
- Kavi writes in casual Sinhala-English ("Singlish"). Reply the same way, short and practical.
  Keep all UI copy, code, comments and commit messages in plain English.
- Ask before big product decisions (money rules, who-can-do-what). Small UI and code choices: just decide.

## What the app is
**Kotasa** (කොටස = "a share") — *Share it. Settle it.* Shared expenses for any group: an office (daily
breakfast/lunch orders, rides, cakes), friends, a trip, a family. Anyone can pay; the app tracks who owes
whom; a weekly SMS tells each person their total with a link to a read-only bill.
**Multi-tenant:** anyone signs in, creates or joins groups; groups are fully isolated; one person can be
in many groups. Design and decisions: `docs/multi-tenant-plan.md`.

Product decisions Kavi made (don't change without asking):
- **Not just meals.** Any expense ("Uber case") can be added and split. Meals are one module.
- **Anyone pays, app tracks** person-to-person debts (Splitwise-style), not a single central kitty.
- **Split:** equal (default), by item, or custom amounts per person. By item (Kavi, 2026-11-12): each item is split
  equally between who had it; tax, charges and discounts are shared **in proportion** to each person's items
  (never equally). "Scan a bill" reads a bill photo into items/charges/discounts (Claude API, `lib/receipt.ts`).
- **Who can do what** is per group: roles are named permission sets (`org_roles`); code checks
  permissions from `src/lib/permissions.ts`, never role names. Defaults: owner/admin = everything,
  member = add expenses + invite. Edit/delete an expense: creator, payer, or `expense.edit_any`.
- **Each group configures itself:** modules (meals, budgets) on/off for any group, own categories,
  own meal slots with cutoffs, billing day, SMS. Circles (sub-groups) and a role editor UI are phase 1b.
- **People without the app** are added by name + mobile. They get the weekly SMS and a read-only bill
  link showing where each amount came from. Registered users get more (ordering, adding, history…).
- **Budgets:** both plain expenses and budgets/funds with an optional limit.
- **Meals:** members order themselves AND admin can enter/fix anyone's order. Prices change daily (per-day menu).
  Orders lock at a cutoff time.
- **SMS:** daily, weekly (billing weekday) or monthly (day of month / last day), set per group
  (`org_settings.sms_frequency`, `billing_monthday`, 20261112). Scheduled + admin can send manually earlier.
  Scheduled run skips people already sent that period. An SMS fee is added to each person's bill at most once a
  week (whatever the frequency), owed to the collector.
- **Report SMS** (Kavi, 2026-12-02, migration 20261202): separate from the balance SMS. Weekly (`report_weekday`,
  default Saturday, from `report_hour` 18) and on the last day of each month, to everyone with activity in that period,
  a link to `/b/<token>/report`. **No SMS fee** for these (monthly: Kavi's call; weekly: same, to be confirmed). One per
  person per period (`report_sms_logs`, unique index), counted in `sms_monthly_cap`. Off by default per group
  (Settings › Bill and SMS); only for groups with SMS on. lib/report-sms.ts, sent by the hourly cron, or Admin › SMS.
- **SMS credits** (Kavi, 2026-12-06, migration 20261206000300): Kotasa's own SMS cost comes back to Vimmik as prepaid
  credits. 1 credit = 1 SMS part (`smsParts`). A group with `org_settings.sms_prepaid` uses credits for every SMS it
  sends (balance, report, test); with none left nothing goes out (counted as "no credits", nothing logged). The group
  admin (`sms.send`) pays Vimmik, then asks on Admin › SMS with the bank reference (`sms_topups`, pending, max 3);
  Kavi approves it in /ops and the credits are added once (`approve_sms_topup`). `take_sms_credits` takes them under an
  advisory lock before each send and a failed send gives them back. **For now every group is free**
  (`sms_prepaid` default false, Kavi 2026-12-06: still testing); Kavi switches a group to prepaid in /ops. The
  in-group SMS fee to the collector stays as it is (Kavi confirmed). Price + Vimmik's bank details: `platform_settings` (/ops › Settings).
- **Ops panel `/ops`** (Kavi, 2026-12-06): only Kavi (`profiles.is_platform_admin`, set by hand in SQL), everyone else
  gets a 404. Usage counts only (people, expenses, payments, SMS, credits per group), never amounts owed, expense
  details or Me data. Credit requests, give/take credits, prepaid on/off, settings, an audit log (`ops_audit`) and
  **Updates**: an in-app banner for every account (`announcements`) on Groups, group pages and Me, until each person
  closes it (`announcement_dismissals`); only the newest live one shows.
- **Notifications** (Kavi, 2026-12-28, migration 20261228000000): web push for signed-in people who turn them on
  (lib/push.ts, public/sw.js; env `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY`, without them the feature is hidden).
  **Payments: a notification instead of the SMS**; the SMS only goes to people without a working device (guests, not turned
  on, every device dead). Payment notifications ignore the group's SMS settings (free); logged in `payment_sms_logs` as
  `pushed`, never counted as SMS. **Weekly / monthly (balance + reports): SMS and notification both**, only for groups with
  SMS on, once per person and period (`push_logs`). `push_subscriptions` = one row per device; logging out removes the
  device's row (cookie `kotasa_push`). Only real push hosts are accepted (lib/push-rule.ts), since our server calls them.
- **Install card** (same date): components/app-device.tsx, on Me, Groups and group pages while not installed (Chrome's
  install box, or the Add to Home Screen steps on iOS), then the "turn on notifications" card. Closing hides a card for
  14 days; Me › Settings and Account always have both. iOS only allows notifications in the installed app.
- **Greeting SMS** (same date): /ops › Greetings, one SMS per mobile number in Kotasa, guests included, paid by Vimmik (no
  group credits, cap or fee). Nothing goes out until Kavi schedules it there; the hourly cron sends it (lib/campaigns.ts).
  Each row is claimed before its SMS, so nobody gets it twice. Opt-outs: `sms_greeting_optouts`.
- **New Year decorations**: 1 to 5 Jan 2027 Colombo time (lib/season.ts), on every page; preview any day with `?newyear=1`.
  Falling logo shares, four fill a plate, a full plate = fireworks writing the year (components/new-year-scene.tsx,
  lib/new-year-canvas.ts). It never takes a tap from a button; reduced motion = no movement; each person can turn it off.
- **Bank details:** a person's `profiles.pay_details` (all groups) or `members.pay_details` (one group, overrides).
  Shown only to people who owe them: Home, settle page, bill link, and in `{owe_lines}` of the SMS
  (`payDetailsFor`, lib/pay-details.ts). Edited in Me › Settings and the group's Account page. An admin
  (`members.manage`) can set them for a **guest only** (People › Edit); never for someone with the app, so nobody
  can redirect another person's payments.
- **Unpaid balances carry forward** automatically.
- **Login:** phone + 6-digit PIN (for people an admin adds), and Google. New people join a group by
  invite link (optionally needing approval) or get added by an admin. Leaving with a balance is allowed:
  member becomes inactive, history stays.
- **Themes:** System (default) / Light / Dark. Must be mobile responsive.

## Stack
- Next.js **16** App Router, React 19, TypeScript, Tailwind CSS v4 (CSS-first config in `globals.css`).
- Supabase (Postgres + Auth) via `@supabase/ssr` and `@supabase/supabase-js`.
- `@phosphor-icons/react` icons (import from `@phosphor-icons/react/ssr`, works in server + client components),
  `@fontsource-variable/geist` (self-hosted font, no Google Fonts fetch).
- UI polish follows the taste-skill `redesign-existing-projects` audit: `card-link` for clickable cards,
  `stagger` on page roots for entrance motion, global `:focus-visible` ring, squircle avatars.
- `src/components/ambient.tsx` (in the root layout) is a fixed background layer: gradient orbs, plus the logo's
  slices floating in the desktop gutters (xl+) with pointer parallax. Only transform/opacity animate, nothing
  moves on phones or with reduced motion. `body` must stay transparent (only `html` has the bg) or it hides this layer.
- Buttons are 3D (lit edge, lip, coloured shadow). `glass` + `bezel` utilities are for fixed-size surfaces only
  (auth screens). Don't put `backdrop-filter` on scrolling lists. Login/setup use `AuthShell`.
- Vercel hosting; the weekly SMS route is called hourly by Supabase pg_cron (20261027, URL + secret in Vault). SMS via Text.lk (Sri Lanka, pay-as-you-go, no monthly fee; Kavi chose it
  2026-10-10 over Notify.lk's Rs 3000 + monthly minimum). Notify.lk stays as `SMS_PROVIDER=notifylk`.
  Admin SMS page also has a free "Send on WhatsApp" (`wa.me`) link per person: no fee, not logged.

## Next.js 16 gotchas (this project hit all of these)
- Middleware is now **`src/proxy.ts`** exporting `proxy()`. Don't create `middleware.ts`.
- `cacheComponents: true` is on. Anything reading cookies/searchParams/params must be under a
  `<Suspense>` boundary. Pattern used: layouts render `<Suspense><Gate>{children}</Gate></Suspense>`
  where `Gate` is an async component that does the auth check.
- `cookies()`, `params`, `searchParams` are **async** — always `await`.
- Typed helpers `PageProps<"/route">` / `LayoutProps<"/route">` come from `next typegen`
  (runs during build/dev). If `tsc` says `Cannot find name 'PageProps'`, run `npx next typegen` first.
- After a mutation in a server action call `refresh()` from `next/cache` (no `use cache` is used anywhere),
  **also right before a `redirect()`**: without it the redirect can show the cached old page (Settle looked like it
  did nothing, people tapped again and paid twice).
- Payments go through `saveSettlement` (lib/ledger.ts) -> `record_settlement` RPC (20261023): a per-form
  `client_key` makes a double submit save once, and the same payment within 24 hours asks "Add anyway?" (20261224).
- **Deleting a payment** (Kavi, 2026-12-24, migration 20261224): soft delete (`settlements.deleted_at/deleted_by`), never a
  hard delete. The `ledger` view leaves deleted ones out, so **read payments from `ledger`** (source = settlement, payer =
  creditor), not from `settlements`, or a deleted one counts again. What a payment paid for isn't stored (walkEntries), so
  nothing else to release. `delete_settlement` / `restore_settlement` RPCs check who (recorder, receiver,
  `settle.record_any`), closed books, and log to `settlement_events`; restore is refused once the same payer paid the same
  receiver again. UI: Payments (delete, Undo toast, "Others" tab, Deleted payments), components/payment-delete.tsx.
- **The receiver confirms every payment** (Kavi, 2026-12-24; for past dates since 2026-11-12, migration 20261113): a payment
  recorded by anyone but the receiver goes to `settlement_claims` (pending, NOT in the ledger) and waits for the receiver
  to confirm on Home. "They paid" (recorded by the receiver) counts at once. A guest receiver: anyone with
  `settle.record_any` confirms, never the recorder; but when such a person records it dated today, it counts at once (a
  group with one admin could never pay a guest otherwise). The rule is `needsConfirming` (lib/claim-rule.ts, shared by the
  form and the action). `confirm_settlement_claim` RPC saves it once; a date closed by then is saved today with
  "paid <date>" in the note. Not received = declined; the recorder can cancel.
  lib/claims.ts, components/payment-claims.tsx, `decideClaim` in actions/money.ts.
- **Payment SMS** (Kavi, 2026-12-24, migrations 20261224000100 + 000200): marked as paid -> SMS to the receiver; marked as received
  (confirmed, or recorded by the receiver) -> SMS to the payer, with what is still open between them;
  "Not received" -> SMS to the payer. Never to the person who tapped. No SMS fee; counted in `sms_monthly_cap`, credits when prepaid, at most 6 a day
  from one person to another. `org_settings.payment_sms` (default on, Settings › Bill and SMS), only with SMS on.
  `payment_sms_logs` gets its row before the send (unique index), so nothing goes out twice. Sent from `after()`:
  a payment never waits for an SMS. lib/payment-sms.ts, texts in lib/messages.ts, log on Admin › SMS.
- Dev mode validates instant navigation. A layout's `<Suspense>` doesn't cover client navigations
  between its child pages, so every segment with a layout has its own `loading.tsx`
  (`g/[slug]/` and `g/[slug]/admin/`). Add one when you add a new layout.
- `getAuthUserId()` calls `await connection()` before Supabase `getClaims()`, because `getClaims()` reads
  `Date.now()`, which is not allowed during prerender. Keep it.
- Read `node_modules/next/dist/docs/` before using an API you're unsure about.

## Tailwind v4 gotchas
- Custom classes are defined with `@utility` in `globals.css` (`card`, `btn`, `btn-primary`, `btn-ghost`,
  `btn-danger`, `input`, `label`, `pill`, `tbl`). `@apply` of a custom class only works between `@utility`s.
- Don't name a utility `table` (clashes with Tailwind's `table`) — that's why it's `tbl`.
- Colors are CSS variables exposed via `@theme inline`: `bg`, `surface`, `surface-2`, `ink`, `muted`, `line`,
  `brand`, `brand-ink`, `brand-soft`, `brand-strong`, `amber`, `amber-soft`, `amber-ink`, `danger`,
  `danger-soft`, `info-soft`, `info-ink`. Use these (`bg-surface`, `text-muted`…) — never raw hex in components,
  or dark mode breaks.

## Theming
- Light tokens on `:root`; dark tokens under `:root[data-theme="dark"]` AND
  `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }`. Keep both blocks in sync.
- An inline script in `src/app/layout.tsx` applies the saved theme (localStorage `theme`) before paint.
- `src/components/theme-toggle.tsx` is the System/Light/Dark switch.

## Architecture
```
src/proxy.ts                 refresh Supabase session; logged-out -> /login (with ?next= for /g/ and /join/)
                             (public: /login /signup /setup /auth /b/); "/" -> /start when logged in
src/app/page.tsx             landing page for logged-out visitors (static). Logged-in people never see it.
                             Server-action redirects skip the proxy, so after login redirect to /me, never "/"
src/app/privacy, terms       public legal pages (needed for Google brand verification); contact = BRAND.contactEmail
src/app/signup/              Google sign-up (shows "not open yet" when NEXT_PUBLIC_GOOGLE_LOGIN=off)
src/app/welcome/             onboarding after a brand-new Google account (auth callback sends it here unless it
                             came from an invite): name, currency, income -> monthly main budget / create group /
                             join by link / skip. finishWelcome in actions/auth.ts
src/app/me/                  Me: private personal budgets (docs/personal-budget-plan.md). Today (safe to spend,
                             quick add), add, spending (+[id] edit), budgets (+new, [id]), settings (currency,
                             income, payday, categories, per-group feed + category mapping)
  insights/                  one month against your own usual (?m=YYYY-MM, ?src=own|groups, ?span=12): tips, month
                             by month, by category vs usual, by weekday, most often, biggest. Desktop nav has it;
                             on a phone it opens from Today and Spending. View = components/me-insights-view.tsx
src/app/groups/              your groups, pending joins, create a group, "Across all your groups" (per-person net
                             over every shared group, lib/across.ts; same person = profile, else guest mobile/email)
src/app/join/[code]/         accept an invite link
src/app/g/[slug]/            one group (layout: requireMember(slug), group switcher, nav by modules/perms)
  page.tsx                   home: net balance, you owe / owes you ("I paid" / "They paid" open Settle, nothing is paid
                             in the app), today's meals, recent activity, then a row of shortcuts (People, Reports,
                             Insights, Help). Keep Home short: new pages get a shortcut, not another full-width card
  expenses/ new/ [id]/       list (week + "involving me"/"everyone", ?q= searches title+note over all weeks), add
                             (?from=ID = "Add again" from an earlier expense; "Same as before" chips = the people
                             sets of my last expenses), detail/edit (?edit=1)
  meals/                     weekly meal picker (module)
  budgets/ [id]/             budgets with limit + progress (module)
  settle/                    record a payment (?to=ID / ?from=ID &amount=)
  insights/                  one month of group spending (?month=YYYY-MM): totals vs the usual, tips ("Worth
                             knowing"), six months of trend, by category (your share / everyone else), by weekday,
                             who paid, biggest. Expenses + meal orders; not balances, payments or SMS fees.
                             View = components/insights-view.tsx
  report/                    Reports (Home): my statement for a week or month (?week=|?month=, ?show=open|settled):
                             my share, who paid, settled/open per item and with whom (FIFO per person), payments, to
                             settle now, all-time open amounts (lib/statement.ts, components/statement-view.tsx).
                             ?scope=group = whole group (lib/group-report.ts): expenses for every member, balances and
                             payments only with canSeeOverview. "Download PDF" = window.print(); @media print in
                             globals.css forces light tokens (Kavi chose print-to-PDF over a PDF library, 2026-12-02)
  with/                      "You and everyone" (Home): everyone you have lines with, to settle now + all square
                             (getCounterparts), so history with settled people stays reachable (components/people-balances.tsx)
  with/[id]/                 "why do I owe X this much?" (Home › why?): amount to settle (getPairs), what is directly
                             between the two (pair_balances) with totals by kind, the difference explained as chains
                             ("sahiru -> PRAMILA -> you became sahiru -> you", explainMoves), what is still open (oldest
                             paid first, walkEntries), every entry with its balance after (getAllBetween, all time),
                             CSV (export ?type=with&id=). lib/between.ts = pure maths, components/between-view.tsx = view,
                             shared with the public b/[token]/with/[id]
  export/route.ts            CSV downloads: ?type=history (my lines, all time), ?type=expenses&month=YYYY-MM
                             (lib/export.ts; lib/csv.ts toCsv guards against spreadsheet formulas)
  payments/                  Payments (Home): every payment I made or got, all time (?show=paid|got|others, ?with=ID), totals,
                             "waiting to be confirmed" claims, and per payment what it paid off: FIFO per person
                             (walkEntries' `paidOff`), also costs it covered in advance, the unused part explained (lib/payments.ts)
  activity/                  your activity: every line that involves you, all time, + CSV (Home › Recent activity › See all)
  account/                   profile, theme, PIN, bill link, link to activity, leave group
  guide/                     "How Kotasa works": idea, benefits, balance example, per-feature steps (only enabled
                             modules), admin note, FAQ. Linked from Home and Account. Keep it in sync with features.
  admin/                     overview, packing, menu, orders, people (invites, approvals, roles), sms, settings;
                             tabs shown per permission (lib/admin-links.ts); /admin -> first allowed tab
                             overview = the group's dashboard (lib/overview.ts): still to settle, who owes / is
                             owed + last payment, "Needs attention", who pays whom, spending trend. Open to
                             sms.send, books.close or settle.record_any (people who already see every balance)
src/app/b/[token]/           PUBLIC read-only bill for one member (from SMS), noindex. report/ = the same statement
                             (link in the report SMS). "How it adds up" next to each person
                             and the all-square list open b/[token]/with/[id] (same BetweenView, no expense links)
src/app/auth/callback/       Google: linked login -> done; else profile by verified email + claim invited members.
                             A signed `kotasa_link` cookie (Me › Settings "Connect Google") links it to that profile
                             Logins: Me › Settings "Sign-in" card sets number + PIN or connects Google. A Google
                             sign-up that already had a phone account joins it with number + PIN (welcome step 1 or
                             settings): mergeNewProfileInto (lib/accounts.ts), only while the new one has no Me data
src/app/start/route.ts       where a login lands (landingPath, lib/auth.ts): /me for people with Me data, else their
                             last (or first) group's Home, else /me. Login actions resolve "/start" themselves (land()
                             in actions/auth.ts) because a server-action redirect renders a page, not a route handler
src/app/login, setup         setup = first-run only (first account + first group)
src/app/api/mcp/             MCP server for Claude (read-only tools, lib/mcp/tools.ts). Tokens come from Supabase Auth's
                             OAuth 2.1 server; /oauth/consent is its consent page; /.well-known/oauth-protected-resource
                             points clients there. Everyone for now, later plans only (mcpAllowed). docs/mcp-connector.md
src/app/ops/                 platform admin (Kavi only, lib/ops.ts requireOpsAdmin -> 404): overview, groups (+[id]: usage,
                             prepaid switch, give credits, history), topups (credit requests), updates (banner), settings, log
src/app/api/cron/weekly-sms  hourly pg_cron at :00 Colombo (Bearer CRON_SECRET), loops groups with SMS on; ?force=1 ignores day/hour
src/app/actions/             ALL writes: auth.ts, expenses.ts, money.ts (settle, budgets), meals.ts, admin.ts,
                             personal.ts (Me; profile comes from the session only)
src/lib/
  auth.ts                    getCurrentProfile, requireMember(slug) -> OrgContext, can(), requirePermission,
                             requireMemberFromForm (hidden "org" field), requireModule, getMemberships
  org-db.ts                  orgDb(orgId): select/insert/update/delete always scoped to one group
  me-db.ts                   meDb(profileId): same idea for Me tables (personal_*), plus spend()/seed() RPCs
  personal.ts                getMe (seeds categories), getSpend, budgetStatus (periods, carry, safe-to-spend),
                             getHabits (quick-add chips), suggestBudget, getGroupFeeds
  periods.ts                 day/week/month/year/payday/custom ranges, closedPeriods for rollover
  quick-add.ts               one-line parser ("uber 1,200 yesterday"), category guess (history, then keywords)
  currency.ts                Me currencies, money(n, cur), currencyForCountry
  accounts.ts                createGroup, invites (find/accept), Google profile linking, cron group list
  org-config.ts              categories, meal slots, roles, invites, slugify/keyify, expense icon map
  permissions.ts             permission keys + labels
  ledger.ts                  listMembers, getPairs(orgId) (rpc pair_balances), summarize, getLedgerFor
  logins.ts                  PIN login create/update per profile; profileOwnedByOrg (who may reset a PIN)
  sms.ts                     buildWeeklyMessages, sendWeeklySms (per group, monthly cap), Text.lk / Notify.lk senders
  payment-sms.ts             textReceiver / textPayer / textDeclined: SMS about one payment (marked as paid, received, not received)
  push.ts                    pushTo (all of a person's devices, true = delivered to at least one), pushOnce (periodic)
  campaigns.ts, greeting.ts  greeting SMS: queue + send (runDueCampaign), and the pure text / audience rules
  sms-credits.ts             prepaid SMS: chargeSms (free groups always ok) before a send, giveBackCredits after a failed
                             one, creditsLeft, platformSettings, groupTopups
  ops.ts                     /ops reads (ops_group_usage / ops_totals RPCs, counts only) and writes, each logged in ops_audit
  announcements.ts           liveAnnouncementFor(profile), dismissAnnouncement; banner = components/announcement-banner.tsx
  insights.ts                pure rules behind every Insights screen (no DB, no AI): analyse(entries, month) and
                             meTips / groupTips / adminTips. A running month is compared like for like ("by day 15
                             you usually spend…"); "the usual" = average of up to 3 months before. Tips: warnings,
                             then good news, then the rest; pages show 4 (Overview 6)
  group-spend.ts             monthsSpend(org, months): expenses + meal orders per month, paged; spendEntries()
  overview.ts                canSeeOverview(ctx), getOverview(ctx) for Admin › Overview
  split.ts                   splitEqually (cent-exact), splitByItems (by item; extras pro rata, cent-exact), billTotals
  receipt.ts                 scanReceipt: bill photo -> items/charges/discounts via Claude (structured output).
                             Off unless ANTHROPIC_API_KEY is set; receipt_scans caps 40/group, 15/person a day
  pay-details.ts             payDetailsFor(orgId): member's bank details, else their profile's
  messages.ts                remindText / paidText: ready chat messages (Home bell "Remind", "Tell them" after a
                             payment, "Paid? Tell X" on the public bill). Sent through components/share.tsx
                             ShareButton (share sheet, else wa.me with no number), so no member ever sees another
                             member's phone number or bill link. PayTo (same file) = bank details + copy account no.
  time.ts                    Asia/Colombo dates as "YYYY-MM-DD" strings, weeks start Monday
  phone.ts                   normalize to 94XXXXXXXXX, displayPhone, PIN email helper
  brand.ts                   BRAND name/tagline/colors, appUrl()
  types.ts                   shared types, rs() money formatter, round2
src/components/              UI (client components end in forms/pickers; bits.tsx = shared server bits)
                             insight-bits.tsx = TipList, Delta ("12% more than usual"), Columns (thin column
                             chart, pure CSS), Segmented. `p { text-wrap: pretty }` in globals.css is unlayered and
                             switches wrapping back on, so `truncate` on a <p> does nothing: use a div or span
                             org-field.tsx = hidden "org" input every group form needs
supabase/migrations/         init + multi_tenant (orgs, profiles/members, roles, circles, invites, composite FKs)
scripts/make-icons.mjs       regenerates logo/app icon set (uses sharp)
```

## Data model (Postgres, `public`)
- `profiles` — a human who can log in (global). `phone` (unique, PIN login), `email` (verified, unique),
  `last_org_id`. `profile_logins` — auth.users ↔ profiles, many-to-one. `method`: pin | google | email.
- `orgs` — a group: `slug` (URL), `name`, `kind`, `plan`. `org_settings` (one row per org): modules,
  collector_id, billing_weekday (1=Mon), sms_send_hour, sms_enabled, sms_fee, sms_monthly_cap, sms_template
  (must contain `{total}` and `{link}`), `pay_note` (20261024, "How to pay", shown on Home and the bill when owing). `org_roles` (key, label, permissions[]), `org_categories`,
  `org_meal_slots` (key, label, cutoff), `org_invites`, `circles` + `circle_members` (phase 1b UI).
- `members` — someone inside one group: `org_id`, `profile_id` (null = SMS-only guest), `role_key`,
  `status` active | pending | inactive, `phone` (SMS), `view_token` (24 hex, for `/b/<token>`).
- Money tables all have `org_id`: `expenses` + `expense_shares` (sum of shares = amount; a by-item expense is
  `split_type='custom'` plus `expenses.bill` jsonb {items[{name,amount,people}], extras[{label,amount,kind}]},
  shares computed by splitByItems and stored as usual, so the ledger never reads `bill`), `budgets`,
  `menu_items` (per date + meal slot), `orders` (one per member/date/slot; `payee_id` = collector at order
  time, item name/price snapshotted), `meal_payers` (who paid the vendor for one date + slot; set on the
  packing page; new orders take it as `payee_id`, else the collector). Shared meal items (family pack,
  drinks) are `expenses` with `meal_date` + `meal` set, split among who ate, paid by that meal's payer.
  **Shared-bill meals** (`org_meal_slots.pooled` default, `meal_days` per-day override): nobody picks an item;
  people join (`meal_joins`) and the bill (shared items) is split equally among them, re-split on every
  join change by `resplitMeal` (lib/meals.ts; custom-split bills are left alone). `settlements`, `sms_logs` (fee only on first *sent* SMS per member
  per week). Their person columns keep the old names (`person_id`, `paid_by`, `from_person`…) but point
  at `members`, through **composite FKs `(org_id, x) -> members (org_id, id)`**, so the DB itself rejects
  any cross-group reference.
- **One person, one member row per group.** Joining by invite takes over a guest with the same mobile/email
  (not on approval invites). `syncMemberContacts(profile)` copies the account's phone/email onto its member rows
  whenever they change. Leftover duplicates show "Same as X?" on People; `merge_members(org, from, to)` RPC moves
  all history (shares summed, self-payments dropped) and deletes the guest row.
- **Several payers:** `expense_copayers` (expense, member, amount) and `meal_copayers` (date, meal, member,
  payer_id, amount). The main payer (`paid_by` / the meal's payer) is still owed every share; each co-payer is owed
  their part by the main payer (extra ledger rows labelled "(paid part)"). `lib/payers.ts`: readCopayers (form rows
  `copayer_id` + `copayer_amount`), paidByEach, getExpenseCopayers.
- New groups: `create_org(...)` RPC (seeds roles, settings, categories, meal slots by kind, owner member).
- **Platform** (20261206000300, not per group): `platform_settings` (one row: `sms_credit_price`, `pay_details`),
  `sms_topups` (a group's request: credits, amount, reference, status pending/approved/declined/cancelled),
  `sms_credit_entries` (the credit ledger: + topup/gift/refund, - usage/adjust; credits left = sum), `announcements`,
  `announcement_dismissals`, `ops_audit`. `org_settings.sms_prepaid` (default false = free).

**Me (personal)**: `profiles` has `currency`, `monthly_income`, `payday`, `plan`. Tables `personal_categories`,
`personal_category_map`, `personal_group_feed`, `personal_expenses`, `personal_budgets`, all keyed by `profile_id`.
`personal_spend(profile, from, to)` returns what you consumed: own entries + your expense shares, meal orders and
SMS fees from every group (not what you paid for others, not settlements). `counted=false` for groups in another
currency. All Me totals come from it. Nobody but the profile ever reads Me data.
**One budget per entry** (Kavi, 2026-12-06, migration 20261206000100): a row counts in one budget only, never in two.
`personal_expenses.budget_id` (FK `(profile_id, budget_id)`, so only your own budgets) is the budget picked when adding
(quick add chip / full form, shown with 2+ budgets). Unpicked rows and all group shares go by `budgetFor`
(lib/budget-pick.ts, pure, also used by the forms): a budget for its category (a custom/trip one first), else the
main budget, else the first all-spending one, only budgets whose first period has started. A row picked into a
removed (archived) budget stays out of the others. `budgetStatus(b, rows, budgets, …)` needs all active budgets.
Gotcha: identical Supabase GETs in one render are deduped by Next, so a re-read after a write in the same render
must differ (see getMe).

**Ledger** (view `public.ledger`): each row = `debtor owes creditor amount` inside one `org_id`, with
`source` (expense | meal | sms | settlement), `ref_id`, `label`, `entry_date`, `circle_id`.
A settlement A→B is stored as **B owes A** so it cancels A's debt.
`pair_balances(p_org, p_until, p_circle)` nets per pair → rows with positive amount. `group_balances` (same args)
is what `getPairs` calls: with `org_settings.simplify_debts` on (default, Settings › Modules "Fewest payments") and
no circle, it starts from pair_balances and shortens chains (X owes Y owes Z -> X pays Z) only when X and Z share a
ledger line or Z is the collector, so nobody is told to pay a stranger (20261016); else it returns pair_balances.
Then `pass_through` (20261113, simplify on only): **anyone whose net is >= 0 is never told to pay**; what passes through
them goes debtor -> creditor directly, even to a stranger (Kavi: a settled person must never be asked to pay again).
Fuzz-tested with PGlite: without it, a payment between two people could give a settled third person "you owe X".
**Payments are stable** (Kavi, 2026-12-06, migration 20261206000000_stable_payments): paying part of a line takes exactly
that much off that line and moves no other line. Only the part of a payment that doesn't fit a line between the same two
people is re-routed (simplify_with_frozen rule, then pass_through). Known pairs come from non-settlement lines only
(`known_pairs`, passed to `simplify_flows_k` / `simplify_with_frozen_k` / `pass_through_k`).
**Replay** (Kavi, 2026-12-06, migration 20261206000200_balances_replay): with simplify on, `group_balances` replays the
group in recorded order (`created_at` of the expense, meal order, SMS or payment), from the latest close's frozen
balances or nothing. Everything recorded between two payments is added to the balances as they stood, with those held
fixed (simplify_with_frozen rule: a chain runs through a balance only as its second step), then pass_through; each
payment comes off the balances as they stood. So a chain only goes through a debt that is still open: before this,
a debt paid long ago still made chains (Mahesh bought Pramila's lunch, she was told to pay Kavi). Fuzz-tested on dev:
nets always equal the raw ledger, nobody with net >= 0 pays, partial payments never move other lines, simplify off
unchanged. Speed: a 12-person office with a year of daily lunches and 669 payments takes ~270 ms per call (a close
starts the replay from its frozen balances, so closing the books keeps it short).
Never compute balances in JS from raw tables; use `getPairs(orgId)` / `summarize()`.

**Closing the books** (20261018, Admin › Close books, permission `books.close`): `close_books(org, through, by)` stores
`group_balances` at that date in `org_closings` + `org_closing_balances` (frozen, never recalculated). With a close in
force, `group_balances` = frozen balances, minus payments since between the same two people (they pay the frozen
amount first), then anything else new between those two nets against what's left; the rest since is simplified by
`simplify_with_frozen` (20261023): a chain may run through a frozen amount only as its second step (W owes X something
new, X has a frozen debt to Y -> W pays Y), so a frozen amount only changes when one of its two people pays, gets paid
or is owed something new, and paying "the wrong person" or money going round in a circle cancels out. Since
20261206000200 (simplify on) this is simply where the replay starts. A manual close is up to yesterday at most (today stays open); the Close
books page previews the balances it will save (`?through=`). SQL was checked with PGlite + a fuzz test (nets always
equal the raw ledger).
Trigger `guard_closed_books` refuses any insert/update/delete of money rows dated on/before the close (`merge_members`
bypasses it with `kotasa.allow_closed`); actions check first with `closedError()` (lib/closing.ts) for a clear message.
Only an owner can reopen (deletes the latest close). `org_settings.auto_close`: the cron closes up to yesterday on the
billing day. The SMS fee is skipped for a week whose last day is closed.

## Security rules (keep these)
- RLS is enabled on every table with **no policies** → browser keys can read nothing. Advisor shows
  "RLS enabled no policy" as INFO; that's intentional.
- All data access is server-side with the service-role client, **after** `requireMember(slug)` and
  `can(ctx, ...)` checks. Group data goes through `orgDb(ctx.org.id)` only; eslint forbids
  `createAdminClient` in `src/app` and `src/components` except actions/auth.ts, actions/admin.ts and
  auth/callback (identity-level code). Every server action re-checks membership and permissions.
- Group forms post a hidden `org` (slug) via `<OrgField />`. It only selects which membership to check;
  never trust hidden fields for who the user is. Validate every id in a form against the group (orgDb).
- Not a member of a group (or no such group) = 404, so group slugs can't be probed.
- Nobody grants a permission they don't hold; only owners change owners; a group keeps ≥ 1 owner.
  An admin may set/reset a PIN only for a profile that lives entirely in their group (`profileOwnedByOrg`).
- `pair_balances` and `ledger` are revoked from anon/authenticated.
- PostgREST embeds: `members` → `orgs` must be written `orgs!members_org_id_fkey(*)`. A table whose primary key
  holds both `org_id` and a member FK (like `meal_joins`) counts as a second members↔orgs path, and a plain
  `orgs(*)` then fails with PGRST201 (the groups list goes empty). Check embeds after adding such a table.
- PIN logins use an internal email `<phone>@AUTH_EMAIL_DOMAIN`; look up the auth email via
  `auth.admin.getUserById` (don't rebuild it), since Google users may add a PIN later.
- `/b/[token]` is public by design; only show that member's data, from their own group.

## Commands
```bash
npm run dev
npx next typegen && npx tsc --noEmit   # type-check
npx eslint src
npm test                                # real migrations in in-memory Postgres (PGlite); tests/fake-app.mjs runs src/lib against it
npm run build
node scripts/make-icons.mjs             # after changing the logo
```
Run typecheck + lint + test + build before saying something is done.

## Environment (.env.local, never commit)
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (publishable key), `SUPABASE_SERVICE_ROLE_KEY`
(secret, server only), `NEXT_PUBLIC_APP_URL`, `AUTH_EMAIL_DOMAIN` (kotasa.local),
`NEXT_PUBLIC_GOOGLE_LOGIN` (`off` hides the button), `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (set: Google's own button +
`signInWithIdToken`, so the consent screen shows our domain; empty: Supabase redirect flow), `CRON_SECRET`, `SMS_PROVIDER`, `TEXTLK_API_KEY`,
`TEXTLK_SENDER_ID` (Notify.lk: `NOTIFY_USER_ID`, `NOTIFY_API_KEY`, `NOTIFY_SENDER_ID`), `ANTHROPIC_API_KEY`
(Scan a bill; empty hides it), `RECEIPT_MODEL` (optional, default claude-opus-5-5). Template in `.env.example`.

## Databases (since 2026-10-11)
- **Prod**: Supabase `fmmsvvuxxctjovgksvqo` (official account). **QA**: `pxuahnbpuapsayariyxy`.
  **Dev**: `itutrhdrqrbvqkysnvdd` (the original project, Kavi's personal account; `.env.local` points here).
  Prod and QA were copied from dev on 2026-10-11, data and logins included.
- Migrations: while developing, apply a new file in `supabase/migrations/` to dev by hand. Prod gets it
  automatically: `.github/workflows/prod-db-migrations.yml` dry-runs on a PR into `main` and runs
  `supabase db push` on a push to `main` (secret `PROD_DB_URL` in the GitHub environment `production`,
  Session pooler URL). Only files not in prod's `supabase_migrations.schema_migrations` get applied.
- So a migration must be safe to run on live data, and the app code that ships with it must work
  before and after it runs (Vercel and the workflow deploy at the same time). Add things; don't
  rename or drop in the same release as the code change.
- Never write to the prod DB by hand without Kavi's explicit OK.

## Current status (2026-10-10)
Done:
- v2 app built; `next build`, tsc and eslint pass. Ledger/balance SQL tested on local Postgres
  (Uber + meals + payment case nets correctly).
- Supabase project **kotasa**, ref `itutrhdrqrbvqkysnvdd`, region ap-south-1, migration `init` applied.
- Runs locally against Supabase. First admin (Kavi) created via `/setup`. Supabase accepts the
  `kotasa.local` PIN email domain.
- Every screen tested end to end in headless Edge (mobile/desktop, light/dark). Covered: guest add,
  menu, meal order, equal split, edit, settle, budget, packing list, orders, public bill `/b/<token>`
  and a bad token (404). Test data was removed afterwards. Not exercised: Google login, SMS send,
  saving settings.

Direction (Kavi, 2026-10-10): Kotasa becomes multi-tenant. Anyone signs up and creates groups of any
kind, each group configures itself, one person can be in many groups, and pricing comes later. Plan:
`docs/multi-tenant-plan.md`. Phase 1 (tenant model) comes before the office starts using the app.
Read the plan before touching schema, auth or routes.

- Phase 1a (multi-tenant model) built on branch `multi-tenant`. Migration `multi_tenant` applied to
  Supabase on 2026-10-10 (Kavi is owner of group "Office", slug `office`). Full e2e run against the
  production build: 82/82 checks across 4 users and 3 groups (PIN users, guests, approval invites,
  guest claim, owner/admin/member/custom Treasurer roles, forged org/participant/edit requests,
  equal + custom splits, settle incl. "between others", budgets, meals + custom slot + module switch,
  categories, SMS dry run, leaving, owner protections, cross-group isolation). Test data removed.

- Me (personal budgets) phase A built on branch `feat/personal-budgets` (2026-10-11), migration `personal`
  applied. E2E 39/39 against the production build (first-visit seeding, quick add + undo, group feed, USD group
  not counted, monthly/daily-carry/custom budgets, safe-to-spend math, category mapping, feed off, income
  suggestion, edit/delete, 404, light/dark, 360px). Test data removed. Next: phase B (bills, goals, owed-to-you).

Not done yet / next steps:
0. Commit and merge `multi-tenant`. Phase 1b: role editor UI, circles UI. A "delete group" feature
   needs a `delete_org()` SQL function: deleting from `orgs` alone fails, because the cascade reaches
   `members` before `expense_shares`.
1. Deploy to Vercel (project not created yet), set all env vars, set `NEXT_PUBLIC_APP_URL`.
2. Supabase Auth → URL config: Site URL + redirect `<app>/auth/callback` (and localhost).
3. Google OAuth client → Supabase Google provider → set `NEXT_PUBLIC_GOOGLE_LOGIN=on`.
4. Text.lk: account (Vimmik) + API key done; test SMS via Admin → Weekly SMS → "Send test" delivered on
   2026-10-10 with `TextLKDemo` (plain, 1 unit). A real weekly run to 3 guests also went out (2 SMS parts each,
   bill link was still localhost). Unicode `type` is untested.
   **Test group:** "Vimmik" (slug `vimmik`, kind friends, SMS on) — Kavi (owner/collector) + guests Mahima, Mahesh,
   Vishwa (Vimmik teammates, real numbers). Keep it for testing; clear only its expenses/sms_logs after a test.
   Request sender ID "Kotasa" in the Text.lk portal (letter + NIC/BR), then set `TEXTLK_SENDER_ID`.

Ideas Kavi may want later (ask first): receipts/photos (stored), push notifications, Sinhala UI. Public signup (email OTP), billing/plans and launch hardening are phases 2–4 in the plan.

## Conventions
- Money: `numeric(12,2)` in DB, `round2()` in TS, format with `rs()`. Equal splits via `splitEqually` (cent-exact).
- Dates: always Colombo-local `YYYY-MM-DD` strings from `lib/time.ts`; don't use `new Date()` for "today".
- Forms: server action + `useActionState`, `SubmitButton`, `FormMessage`. Forms with typed fields use
  `<ActionForm action={...}>` (components/ui.tsx), not `<form action>`: React 19 resets uncontrolled
  fields after every form action, even one that returns an error, which wipes what the person typed. Validate on the server, return
  `{ error }` with a human sentence (what happened + what to do), sentence case, no "please".
- Mobile first: bottom nav is fixed, so page content has `pb-28` on mobile; sticky submit buttons sit at `bottom-20`.
- Accessibility: labels on every input, `aria-label` on icon-only buttons, `aria-current` on nav.
- Commit messages: short imperative subject, explain why in the body.

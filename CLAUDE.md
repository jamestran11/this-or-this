# ThisOrThis

A web app (and later an iOS app) that shows users a **poll** with 2-4 **options** and asks which one they prefer. An option is text ("5080 GPU"), an image, or both. Users vote, and the app shows results.

Vocabulary: always "poll" and "option" in code, database and UI copy. (Early notes said "pair"; that's replaced.)

**Goal:** a robust, working app. Correctness and reliability come first. Prefer well-established, conventional tools and patterns. Avoid clever shortcuts and extra layers.

## Stack

- **Language:** TypeScript everywhere, `strict` mode
- **Web:** Next.js (App Router) + React, Tailwind CSS, shadcn/ui
- **Validation:** Zod for every form and server input
- **Backend:** Supabase (Postgres, Auth, Storage). Hosted, never local (local needs Docker).
  - Project URL: `https://qvtjxnnoaolnyhlzfdso.supabase.co`
- **iOS (later):** React Native with Expo (Expo Go on iPhone, EAS cloud builds; no Mac yet)
- **Hosting (later):** Vercel
- **Repo:** GitHub `jamestran11/this-or-this`, GitHub Actions for CI

Not used, on purpose: Prisma, tRPC, a custom API server. Supabase plus Next.js server code is the backend.

## Architecture rules

1. **Business rules live in the database.** One vote per user per poll, who can create/delete what, upload limits, and later blocking/reporting are enforced with Postgres constraints, Row Level Security (RLS) policies, and Postgres functions where needed. Every table has RLS enabled. The web and iOS apps are thin clients that cannot bypass these rules.
2. **Schema changes are migration files** in `supabase/migrations/`, applied with the Supabase CLI via the `supabase` wrapper in `activate.ps1` (no global install, no Docker). Never edit the schema by hand in the dashboard without capturing it as a migration.
3. **Types are generated from the database** into `packages/shared/src/database.types.ts`. Don't hand-write table types. After each migration is pushed: `supabase gen types typescript --linked --schema public` (keep the 2-line header). Supabase clients are typed with `<Database>`.
   - Migration workflow: `supabase migration new <name>`, write SQL plus tests in `packages/db-tests`, run `test-db` (applies the unpushed migration inside a rolled-back transaction), `supabase db push --remote --dry-run`, then **ask the user** before `supabase db push --remote --yes`, then regenerate types and run `test-db` again.
   - `supabase issues --remote` runs Supabase's security advisor. Known, intentional warnings: "anonymous access policies" on polls/profiles/votes/reports/blocks/storage.objects (anonymous users are real signed-in users here and these policies are scoped to their own rows; guests can't upload, so they own no images), "SECURITY DEFINER function executable" for `create_poll`, `poll_results`, `my_polls`, `report_poll`, `is_admin` and the `admin_*` functions (each is the only way to do its job and does its own auth checks), "RLS enabled no policy" on `private.*` tables (only definer functions read them), "multiple permissive policies" on polls SELECT (the admin policy), and "leaked password protection disabled" (no passwords: sign-in is by email code).
   - Helper functions that policies need but clients must not call go in the `private` schema (not exposed by the Data API), e.g. `private.poll_image_uploads_last_day()`. A policy on a table can't query that same table directly (Postgres reports infinite recursion); use such a helper.
4. **Monorepo with npm workspaces:**
   ```
   apps/web          Next.js app
   apps/mobile       Expo app (later)
   packages/shared   generated DB types, Zod schemas, shared logic, data access (api.ts)
   supabase/         migrations, seed data, config
   ```
5. **Secrets:** only the public anon/publishable key goes in app code, via `.env.local` (git-ignored). The `service_role` key is never used in client code, never committed, and never pasted into chat.
6. **Images:** resized/compressed in the browser before upload; file type and size limits enforced by Supabase Storage bucket settings and policies. Bucket `poll-images` is **private**: images are shown through short-lived signed URLs, so hiding a poll hides its images. Paths are `<user id>/<random uuid>.<webp|jpg>`; no overwrites; `create_poll()` only accepts images the caller uploaded. Uploads go straight from the client to Storage (not through Next.js).
7. Plan the data model so moderation (reporting, blocking, hiding content) can be added without rework. App Store review requires it for user-uploaded content.
8. **Reuse for iOS:** anything both apps need (Supabase calls, validation, limits) goes in `packages/shared` as functions that take a Supabase client (`uploadPollImage`, `createPoll`, `getPoll`, ...). App code keeps only screens and platform-specific work (e.g. shrinking images: canvas on web, Expo image tools on iOS). Next.js server actions stay thin wrappers around the shared functions.

## Testing and verification

Claude must verify its own work before calling something done:

- `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` pass
- **Vitest** for logic and Zod schemas; code that needs a real browser (canvas, image decoding) goes in `*.browser.test.ts`, run in Chromium by `npm run test:browser`
- **Playwright** for end-to-end flows, including screenshots to check the UI visually
- **Security tests** in `packages/db-tests` that try to break the rules (double voting, editing or deleting another user's poll, reading data that should be hidden) and confirm they fail. Run with `test-db` (from `activate.ps1`). They connect to the hosted database, run each test in a transaction that is always rolled back, and apply any not-yet-pushed migrations inside that transaction, so new rules can be proven before pushing. Every new rule gets a test. Not in CI (needs the DB password).
- GitHub Actions runs the checks on every push

## First milestone (web app)

**Status (2026-12-16):** first milestone and UX design milestone complete; next is Moderation (see "Next milestones"). History: steps 1-3 done and verified (user tested email-code sign-up, sign-in and sign-out). Step 4 done and verified (user posted polls with photos). Step 5 done (`*_voting.sql`; home page `/` is the voting screen with Skip; poll pages vote too). Step 6 done and verified (`*_results.sql`, results after voting, `/polls/mine`; user hand-tested 2026-12-16). **First milestone complete**; see "Next milestones" below.

1. Monorepo scaffold, Next.js app, Supabase client wiring, CI
2. Data model + RLS (`supabase/migrations/*_init_polls.sql`): profiles, polls, poll_options (2-4, text and/or image), votes (one per user per poll, final). Counts maintained by triggers. Polls are created only via `create_poll()`; `next_poll()` picks a random unvoted poll.
3. Auth with Supabase
4. Image upload for options (Supabase Storage, paths `<user id>/...`)
5. Voting flow: show the next poll the user hasn't voted on, record the vote
6. Results view: vote counts and percentages per option (`computePollResults` in packages/shared)

**Decision: anonymous voting is allowed.** Visitors get a Supabase anonymous account automatically (it can be upgraded to a full account later). One vote per account per poll is enforced by the votes primary key. Known limit: a new private window or cleared cookies means a new anonymous account. Supabase's per-IP rate limit on anonymous sign-ins slows abuse; add CAPTCHA (Cloudflare Turnstile) later if needed.

**Decision: only full (non-anonymous) accounts can create polls**, max 20 per day. Anonymous visitors can vote only.

**Decision: results only after voting** (or for the poll's creator), enforced in the database: the count columns (`polls.total_votes`, `poll_options.vote_count`) have no SELECT grant; counts come only from `poll_results()` and `my_polls()`. Poll tables use column-level grants, so a new column is unreadable until granted, and clients must select columns explicitly (no `select *`).

**Decision: sign-in is by emailed one-time code** (no passwords, no OAuth for now). `/sign-in` handles both:
- Not signed in: `signInWithOtp` (creates the account if new), then `verifyOtp` type `email`.
- Guest (anonymous): `updateUser({ email })` keeps the same user id, so their votes carry over; then `verifyOtp` type `email_change`. If the email already has an account, fall back to normal sign-in and warn that guest votes don't move.
- Guests never see "Sign out" (it would orphan their votes). Anonymous sessions are created lazily when someone first votes, not on every page view, so crawlers don't create users.
- **Anonymous sign-in happens on the client (browser / phone), never on the server.** Supabase rate-limits anonymous sign-ins per IP; from a hosted server every visitor would share one IP and the whole site would be capped at 30 new voters/hour.
- `next_poll(p_skip)` works without a session (visitors see polls before they have an account). Apps keep the last 50 skipped poll ids client-side (`rememberSkip`); once everything left was skipped, skipped polls come back.
- Codes are 8 digits (`OTP_LENGTH`, must match `auth.email.otp_length`). Email templates (`supabase/templates/code.html`) show `{{ .Token }}`, not links.
- Email is sent through **Resend** (custom SMTP, configured by the user in the Supabase dashboard; the API key never goes through Claude or the repo). The SMTP settings are deliberately NOT declared in `config.jsonc`, so `config push` leaves them alone. Sender is `onboarding@resend.dev`, which only delivers to the Resend account owner's email until the user verifies their own domain in Resend (needed before launch). Limit: 30 emails/hour. (Free-tier Supabase refuses custom email templates without custom SMTP.)
- Auth settings live in `supabase/config.jsonc` and must mirror the hosted project. Before `supabase config push`, run `supabase config diff` and make sure only the intended changes appear, then ask the user. Never push the generated defaults blindly (they would, for example, disable anonymous sign-ins).

## Next milestones (tentative order, agreed 2026-12-15)

Each starts with a plan for the user to review before coding.

1. **UX design.** Plan: (a) UX review, (b) visual direction: mock up 2-3 styles of the voting screen (before and after a vote) for the user to try and pick, (c) build the chosen style across the app plus the UX fixes the user picks. Mockups come before any real code changes.
   - **(a) UX review done 2026-12-16** (read-only Playwright run against a production build, phone + desktop, signed out and signed in; no votes or posts made). Ranked findings:
     - Big: (1) no explanation for first-time visitors, and signed-out visitors can't see that posting exists; (2) "Which one?" default title on almost every poll, so polls say nothing and My polls is a list of identical rows with no thumbnails; (3) voting feels flat (small "Thanks for voting!", grey bars, no reveal moment, no winner highlight, no momentum); (4) switching polls blinks: ~0.5 s of nothing, then ~1 s of empty grey cards until images load (preload the next poll and its images).
     - Medium: (5) images letterboxed in grey squares (`object-contain`); (6) wasted space: poll uses the top half of a phone screen, Skip is a small corner button, desktop cards small, no keyboard shortcuts; (7) no share button, and shared links have a generic title and no preview image; (8) guests are never asked to sign up at a good moment (e.g. right after voting); (9) crowded member header on phones, "New poll" twice on My polls, "Sign in" shown on the sign-in page itself; (10) plain New poll form, no preview, small picture button.
     - Polish: (11) no identity: all black/white/grey, plain text logo, default Next.js favicon; (12) default Next.js 404 page (different font, no way back); (13) weak hover state on desktop options; sign-in card floats mid-screen on phones.
     - Also: test polls ("asdfa") to clean up before launch. (Cleared 2026-12-16 at the user's request: all polls and guest accounts deleted with a one-off SQL script; the user's full account kept; pictures removed by emptying the `poll-images` bucket in the dashboard. Clear again before launch.)
   - **Next:** start (b) with the voting screen (it holds findings 1-6). Decided 2026-12-16: go straight to mockups (they address the findings); the user picks which fixes to build afterwards.
   - **(b) mockups made 2026-12-16** (design canvas, private to the user: https://claude.ai/artifact/SMTkXLMBFNAiytus38UXai). Three phone styles, each tappable plus an "after voting" frame: A Arena (dark, full-bleed options stacked, lime accent, OR badge, results sweep across the images), B Clean cards (light, white poll card, side-by-side options, blue accent, in-card bars), C Poster (yellow, thick borders and hard shadows, tilted cards, VS badge, stamped percentages). All share: intro line for first visit, "@author asks" + real title, cover-fit images, big Skip/Next + Share, streak counter, majority/minority line, sign-up nudge after voting. **Picked 2026-12-16: C Poster, with A's result overlay** (a bar sweeps across each option's picture to its percentage; your pick in the card's orange-red, others dark; losers' pictures go greyscale). The C frames on the canvas show this merge.
   - **(c) build plan (agreed 2026-12-16)**, one step at a time, each verified and committed: (1) look: C theme (yellow ground, ink #121212, Bricolage Grotesque + Inter, 3px borders, hard shadows), logo, favicon, compact phone header, styled 404; (2) voting screen: tilted stacked cards + VS, full-height on phones, `object-cover` images, first-visit line, big Skip/Next/Share, overlay reveal + stamp + "CROWD PICK", majority/minority line, guest sign-up nudge after voting, desktop side by side, keys 1-4 vote / S skip; (3) preload next poll and its images; ~~(4) Share~~ moved to "Putting it online" (user decision 2026-12-16: links are useless before the site is public); (5) restyle New poll form (bigger picture buttons, live preview) and sign-in.
   - Progress: (1) done 2026-12-16 (user tested the account menu). (2) built 2026-12-16 (`poll-voter.tsx`, `vote-streak.tsx`, `countMyVotesSince`); after-vote look checked with a temporary sample-data page; hand-tested by the user. No keyboard shortcuts (user decision). (3) done 2026-12-16: the next poll and its pictures load in the background from the browser (not a server action: Next.js runs a page's server actions one at a time, so it would delay votes); Skip measured at under 10 ms. (5) built 2026-12-16: New poll form with big picture pickers and a live preview (cards shared via `components/poll-cards.tsx`), sign-in card near the top on phones; hand-tested by the user. **UX milestone complete (2026-12-16).**
   - Fixed 2026-12-16: a guest whose account was deleted while its login was still valid (logins last up to an hour) got a wrong "option isn't part of this poll" error. `castVote` now returns code `account_missing` (from the `votes_voter_id_fkey` violation, pinned by a DB test); guests silently get a new guest session and the vote is retried once; members are told to sign in again.
   - **Next (when the user returns): moderation plan** for the user to review before coding: Report button (reasons, one report per person per poll, enforced in DB), auto-hide after N reports pending review, blocking users, a simple admin review page (keep/remove poll, ban account). Open questions for the user: N, and whether guests can report.
   - Decisions: no "@author asks" line yet (accounts have no names; add later as its own step). Titles stay optional; untitled polls show a generic question. Header streak = the viewer's votes since local midnight, from their own votes.
2. **Moderation:** reporting, hiding content, blocking users (required by App Store review for user-uploaded content). The `poll_status` enum (`hidden`, `removed`) is already in place.
   - **Plan (agreed 2026-12-17):** (1) migration + DB tests: `reports` (one per person per poll, reasons spam/sexual/violent/hateful/other + optional note, not your own poll, ~20/day), trigger auto-hides a poll at **3** reports unless an admin kept it, `blocks` ("hide polls from this person", enforced in `next_poll()` and poll pages), admins in `private.admins` (filled only by the user via SQL), admin functions Keep / Remove / Ban, `profiles` ban timestamp (banned: no posting, uploading, voting); (2) Report button (voting screen + poll page); (3) Block button; (4) `/admin` review page; (5) "Under review"/"Removed" badges in My polls; (6) e2e + hand test.
   - Progress: (1) done 2026-12-17 (`*_moderation.sql` pushed, `moderation.test.ts`, 83/83 DB tests). Admins are added by the user in the SQL editor: `insert into private.admins (user_id) select id from auth.users where email = '<their email>';`. (2) built 2026-12-17: flag button by the poll title opens `components/report-panel.tsx` (reasons from `REPORT_REASONS` in `packages/shared/src/moderation.ts`, optional note); sending uses `reportPoll` via `reportAction`, starts a guest session if needed (shared `runWithSession` in `poll-voter.tsx`, also used by voting); feed moves to the next poll with a thank-you line, a poll page shows the thank-you and "More polls". Not on your own or hidden polls. Hand-tested by the user. (3) built 2026-12-17: the poll's "⋯" menu has Report poll and "Hide polls from this person" (`blockUser`/`unblockUser` via `blockAction`/`unblockAction`); hiding moves on at once with an Undo button in the notice (no blocked-people list: accounts have no names yet). Index on `blocks (blocked_id)` in `*_blocks_blocked_index.sql`. (4) built 2026-12-17: `/admin` ("Review", linked from the member menu for admins; everyone else gets the 404 page): queue cards (`app/admin/review-card.tsx`) with status, pictures, reasons, notes; Keep / Remove / Remove + ban creator (ban asks twice) via `moderate()` + `moderateAction`; look checked with a temporary sample-data page. (5) built 2026-12-17: My polls shows "Under review" / "Removed" badges (also fixed garbled "Â·" characters in that file); poll page wording for hidden polls now differs for creator vs moderator. (6) e2e passes (20/20). The user added themselves to `private.admins` 2026-12-17 and confirmed the admin setup works. **Moderation milestone complete (2026-12-17).** Not yet hand-tested end to end: 3 guest reports hiding a poll, then Keep on the Review page (do it before launch).
   - Decisions: **guests can report and their reports count** toward auto-hide (Keep undoes abuse). **Banning removes all of that account's polls.** Terms of use with a no-objectionable-content clause are needed before the App Store (iOS milestone).
3. **Putting it online:** plan agreed 2026-12-17: (A) Share button + poll page titles + Open Graph preview images (no accounts needed), then (B) Vercel (user makes the account and connects the repo; `config.jsonc` site URL via `config push` after a diff), then (C) the user's own domain in Resend, then (D) clear test data and hand-test live on the phone. **Domain: decided later** (go live on `.vercel.app` first; codes reach only the user until then).
   - (A) built 2026-12-17: `components/share-button.tsx` (Web Share API, else copy link; shown after voting and on your own poll; New poll redirects to `/polls/<id>?posted=1` for a "Your poll is up!" greeting). Poll page `generateMetadata`: title = `pollHeadline()` (`lib/poll-text.ts`: title, else "A or B?" from labels, else generic) read with `createPublicClient()` (`lib/supabase/public.ts`, no session) so hidden/unknown polls get the generic title. `polls/[id]/opengraph-image.tsx`: poster-style 1200x630 preview; fonts are WOFF files in `apps/web/assets/fonts` (OFL; next/og can't use next/font); pictures converted to JPEG with `sharp` (direct dependency) because next/og draws WebP as blank; no fragments in next/og JSX (they lay out as rows); cache-control 1 hour. Awaiting the user's hand test of Share.
   - (B) done 2026-12-19: live at **https://this-or-this.vercel.app** (Vercel Hobby, GitHub `jamestran11/this-or-this`, root directory `apps/web`, the two public env vars set in Vercel; pushes to `main` deploy automatically). Supabase `auth.site_url` pushed to that address.
   - The user tried the live site on their phone 2026-12-19 and reports it working. (The first deploy showed "Supabase is not configured" because the env vars weren't set in Vercel. `NEXT_PUBLIC_*` values are built into the site, so changing them needs a Redeploy. They are stored as the "Config" type, not "Private".)
   - Hand tests confirmed by the user on the live site 2026-12-19: Share (link preview shows in a chat app), hiding someone's polls, 3 reports → auto-hide → Keep. All earlier open hand tests are now done.
   - **Paused 2026-12-19:** the user doesn't want to pay for anything yet, so (C) waits (a domain costs money). (D) waits until just before launch.
   - **Next:** (C) their own domain in Resend, then (D) clear test data. Still open from earlier: the user's hand tests of Share, hiding someone's polls, and report → auto-hide → Keep. Original list: Vercel hosting; verify the user's own email domain in Resend so sign-in codes reach everyone. Share button (Web Share API, else copy link; most useful on your own poll after posting and after voting), poll page `<title>` = poll title, link preview images (Open Graph). Delete test polls.
4. **iOS app:** Expo, reusing `packages/shared`.

## Later

- A separate test Supabase project, so e2e tests can vote and post without touching live data (free plan allows 2 projects)
- ~~"Delete my poll" button~~ done 2026-12-19 (`*_poll_delete.sql`: creators can delete their own polls except `removed` ones, which stay as the moderation record; hidden ones can be deleted. Shared `deletePoll` deletes the poll (with `.select("id")`, since an empty result means refused) and then its pictures, best effort. "Delete poll" with a confirm step on your own poll page (`components/delete-poll-button.tsx`) goes to My polls with `?deleted=1`). Awaiting the user's hand test on the live site.
- Scheduled cleanup of unused images (picked but never posted, from deleted polls, from deleted accounts)
- Storage trusts the file type the client reports (it doesn't inspect file contents); acceptable for now since only full accounts upload and images are only shown as images
- Possible AI features: auto-tagging images, flagging inappropriate uploads, suggesting matchups

## Developer environment (self-contained: do not change the system)

Everything lives in `C:\Users\james\ThisOrThis\`. Deleting that folder must return the computer to its original state.

```
ThisOrThis\
├─ ThisOrThis Terminal.cmd   double-click: PowerShell window with tools loaded (script policy bypassed for that window only)
├─ activate.ps1       loads the tools; Windows blocks .ps1 by default, so use the launcher above (never change the system execution policy)
├─ tools\node\        portable Node.js LTS
├─ tools\git\         PortableGit
├─ tools\npm-global\  "global" npm installs land here
├─ home\              stand-in HOME: .gitconfig, .ssh (GitHub key), tool logins
├─ cache\             npm cache, Playwright browsers
└─ this-or-this\      this git repo
```

Rules:

- **Never install anything system-wide.** No installers, `winget`, `choco`, Docker, or Windows services. No changes to the registry, permanent environment variables, execution policy, or the real `C:\Users\james` folder.
- Run CLIs as project dev dependencies via `npx`, not global installs.
- **Supabase CLI: always use the `supabase` command defined by `activate.ps1`, never `npx supabase`.** The CLI ignores HOME and writes to `C:\Users\james\.supabase`; the wrapper redirects it into `home\` for each run. Telemetry is disabled. Don't use `supabase login` (it can store the token in Windows Credential Manager). The wrapper reads a personal access token from `home\.supabase-token` and passes it as `SUPABASE_ACCESS_TOKEN` for that run only. Claude never reads, prints or asks for that token.
- `activate.ps1` points `APPDATA` and `LOCALAPPDATA` at `cache\appdata\` for that window, because Next.js, Vitest and other tools write small config files there. Don't launch VS Code or other apps from an activated window.
- After any tool run, check that nothing new appeared in `C:\Users\james` (outside `ThisOrThis`) or in `AppData`. If something did, report it and remove it.

Commands (from the repo root, after activating): `npm run dev` (web app at http://127.0.0.1:3000), `npm run check` (typecheck, lint, unit tests, build), `npm run test:browser` (browser unit tests), `npm run test:e2e` (Playwright).
- Bind dev servers to localhost (`next dev -H 127.0.0.1`) to avoid Windows Firewall rules. For Expo on the iPhone, use `npx expo start --tunnel`.
- GitHub auth is the SSH key in `home\.ssh`. Git Credential Manager is disabled.
- VS Code is installed normally. The project-only `.vscode/settings.json` (git-ignored) points it at the portable Git and loads `activate.ps1` in its terminals.

## Working style

- I'm learning this stack. Explain important decisions briefly and keep changes small enough to review.
- Commit often with clear messages. Push to `origin main` once checks pass.

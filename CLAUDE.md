# ThisOrThis

A web app (and later an iOS app) that shows users two images and asks which one they prefer. Users vote, and the app shows results.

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

1. **Business rules live in the database.** One vote per user per pair, who can create/delete what, upload limits, and later blocking/reporting are enforced with Postgres constraints, Row Level Security (RLS) policies, and Postgres functions where needed. Every table has RLS enabled. The web and iOS apps are thin clients that cannot bypass these rules.
2. **Schema changes are migration files** in `supabase/migrations/`, applied with the Supabase CLI run via `npx` (no global install, no Docker). Never edit the schema by hand in the dashboard without capturing it as a migration.
3. **Types are generated from the database** (`supabase gen types`) into `packages/shared`. Don't hand-write table types.
4. **Monorepo with npm workspaces:**
   ```
   apps/web          Next.js app
   apps/mobile       Expo app (later)
   packages/shared   generated DB types, Zod schemas, shared logic
   supabase/         migrations, seed data, config
   ```
5. **Secrets:** only the public anon/publishable key goes in app code, via `.env.local` (git-ignored). The `service_role` key is never used in client code, never committed, and never pasted into chat.
6. **Images:** resized/compressed in the browser before upload; file type and size limits enforced by Supabase Storage bucket settings and policies.
7. Plan the data model so moderation (reporting, blocking, hiding content) can be added without rework. App Store review requires it for user-uploaded content.

## Testing and verification

Claude must verify its own work before calling something done:

- `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` pass
- **Vitest** for logic and Zod schemas
- **Playwright** for end-to-end flows, including screenshots to check the UI visually
- **Security tests** that try to break the rules (double voting, editing or deleting another user's pair, reading data that should be hidden) and confirm they fail
- GitHub Actions runs the checks on every push

## First milestone (web app)

1. Monorepo scaffold, Next.js app, Supabase client wiring, CI
2. Data model + RLS: profiles, pairs (image A, image B, creator, optional tags/category), votes (user, pair, choice, timestamp; unique per user+pair)
3. Auth with Supabase
4. Upload a pair of images (Supabase Storage)
5. Voting flow: show the next pair the user hasn't voted on, record the vote
6. Results view: vote counts and percentages per pair

**Decision: anonymous voting is allowed.** Visitors get a Supabase anonymous account automatically (it can be upgraded to a full account later). One vote per account per pair is enforced by a unique constraint in Postgres. Known limit: a new private window or cleared cookies means a new anonymous account. Supabase's per-IP rate limit on anonymous sign-ins slows abuse; add CAPTCHA (Cloudflare Turnstile) later if needed. Uploading pairs may require a full account (decide at step 4).

## Later

- Expo iOS app reusing `packages/shared`
- Content moderation, reporting, blocking users
- Possible AI features: auto-tagging images, flagging inappropriate uploads, suggesting matchups

## Developer environment (self-contained: do not change the system)

Everything lives in `C:\Users\james\ThisOrThis\`. Deleting that folder must return the computer to its original state.

```
ThisOrThis\
├─ activate.ps1       run in each new terminal:  . C:\Users\james\ThisOrThis\activate.ps1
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
- **Supabase CLI: always use the `supabase` command defined by `activate.ps1`, never `npx supabase`.** The CLI ignores HOME and writes to `C:\Users\james\.supabase`; the wrapper redirects it into `home\` for each run. Telemetry is disabled.
- `activate.ps1` points `APPDATA` and `LOCALAPPDATA` at `cache\appdata\` for that window, because Next.js, Vitest and other tools write small config files there. Don't launch VS Code or other apps from an activated window.
- After any tool run, check that nothing new appeared in `C:\Users\james` (outside `ThisOrThis`) or in `AppData`. If something did, report it and remove it.

Commands (from the repo root, after activating): `npm run dev` (web app at http://127.0.0.1:3000), `npm run check` (typecheck, lint, unit tests, build), `npm run test:e2e` (Playwright).
- Bind dev servers to localhost (`next dev -H 127.0.0.1`) to avoid Windows Firewall rules. For Expo on the iPhone, use `npx expo start --tunnel`.
- GitHub auth is the SSH key in `home\.ssh`. Git Credential Manager is disabled.
- VS Code is installed normally. The project-only `.vscode/settings.json` (git-ignored) points it at the portable Git and loads `activate.ps1` in its terminals.

## Working style

- I'm learning this stack. Explain important decisions briefly and keep changes small enough to review.
- Commit often with clear messages. Push to `origin main` once checks pass.

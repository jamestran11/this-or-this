# ThisOrThis

A web app (and later an iOS app) that shows users two images and asks which one they prefer. Users vote, and the app shows results.

This is a side project. It also needs to work as portfolio and resume experience, so favor clean, conventional, well-documented code and industry-standard tools over clever shortcuts.

## Planned stack

- **Language:** TypeScript everywhere
- **Web:** Next.js (React), deployed on Vercel
- **iOS (later):** React Native with Expo, sharing types, API client, and vote logic with the web app where practical
- **Backend:** Supabase (Postgres, auth, image storage)
- **Repo:** GitHub, with GitHub Actions for CI (lint, type-check, tests)

Keep the backend/API clean and client-agnostic so the iOS app is just another client.

## First milestone (web app)

1. Data model: users, pairs (image A and image B, creator, optional tags or category), votes (user, pair, choice, timestamp; one vote per user per pair)
2. Auth with Supabase
3. Upload a pair of images (stored in Supabase Storage)
4. Voting flow: show the next pair the user hasn't voted on, record the vote
5. Results view: vote counts and percentages per pair

## Later

- Expo iOS app (testing with Expo Go on an iPhone; cloud builds through EAS, since there is no Mac yet. A MacBook arrives in about a month.)
- Content moderation, reporting, and blocking users. App Store review expects these for apps with user-uploaded content, so the data model should allow for them early.
- Possible AI features: auto-tagging images, flagging inappropriate uploads, suggesting matchups
- Tests, CI, and a good README with screenshots and a live link

## Developer environment (self-contained: do not change the system)

Everything lives in `C:\Users\james\ThisOrThis\`. Deleting that folder must return the computer to its original state.

```
ThisOrThis\
├─ activate.ps1    run in each new terminal:  . C:\Users\james\ThisOrThis\activate.ps1
├─ tools\node\     portable Node.js LTS (not installed system-wide)
├─ tools\git\      PortableGit (not installed system-wide)
├─ tools\npm-global\  "global" npm installs land here
├─ home\           stand-in HOME: .gitconfig, .ssh, tool logins
├─ cache\          npm cache
└─ this-or-this\   this git repo
```

Rules for Claude and for me:

- **Never install anything system-wide.** No installers, `winget`, `choco`, Docker, or Windows services. No changes to the registry, permanent environment variables, execution policy, or the real `C:\Users\james` folder.
- Prefer project-local dev dependencies run via `npx` (Supabase CLI, EAS CLI, etc.) over global installs.
- Run the dev server bound to localhost (`next dev -H 127.0.0.1`) to avoid creating Windows Firewall rules. For Expo on the iPhone, use `npx expo start --tunnel`.
- Use hosted Supabase, not local Supabase (that would need Docker).
- GitHub auth uses an SSH key in `home\.ssh`. Git Credential Manager is disabled so nothing is stored in Windows Credential Manager.
- VS Code is installed normally (used for other things too). Project-only `.vscode/settings.json` (git-ignored) points it at the portable Git and opens terminals with `activate.ps1` already loaded.
- Never commit secrets: Supabase keys go in `.env.local`, which is in `.gitignore`.

## Working style

- I'm learning this stack as I go. Explain important decisions briefly, and keep changes small enough to review.
- Commit often with clear messages.

Resume PY Store (folder: P Work/PY-Store).

**Read first:** `PY-Store/CLAUDE.md`, then `node backlog/board.mjs`.

## Where things stand
- **Live:** https://store.pydigital.dev, deployed 2026-12-10.
  - D1 `py-store` and R2 `py-store-photos`, both APAC
  - migrations 0001–0005 applied
  - owner account created
  - Telegram bot secret set and chat connected; 08:00 summary cron active
  - first live backup: `app/backups/py-store-2026-12-10.sql` (kept out of git)
- **Code:** in git at github.com/thonpi/py-store (branch `main`). The user commits and pushes.
  - Claude never adds itself to commits: no Co-Authored-By, no "Generated with".
- **No story is in progress.** Every story Claude owns is **In Review** (PYS-11, PYS-17 to 30), waiting for the user to use the live app.
- **Full local acceptance test on a fresh database, all passing:**
  - 89 API checks covering a whole shop day
  - 68 screen visits as owner and staff, in Khmer and English, with no errors
  - an order taken through the screens, and the shop page
  - now in the repo: `npm run test:acceptance` (125 API + 92 screen checks)
- **Local dev data** in `app/.wrangler/` is test data (login owner / secret123). The live site has its own data.

## Next items, in order
1. **PYS-9, user review:** the user runs the live app. Fix what comes in through `/defect` and `/change`, and move In Review items to Done as they're accepted.
2. **PYS-28 refunds, PYS-29 categories, PYS-30 acceptance tests:** built and In Review. Not live yet: the live site needs migration 0006 and a deploy (ask the user first). Run `npm run test:acceptance` before deploying.
3. **Every deploy, after asking the user:** `npm run db:migrate` (only if there's a new migration), `npm run deploy`, then `npm run backup`.

## Waiting on the user
- PYS-9: use the live app and give feedback
- PYS-12: choose an agent and a forwarder, and get their rates
- PYS-13: test batch of 5 to 10 products
- PYS-14: ABA business account / KHQR
- PYS-15: Facebook, TikTok and Khmer24 pages (Backlog)
- PYS-16: ask the GDT about tax registration (Backlog)
- No open questions.

## Start with
`/tracker`, then `/run`. Open Claude Code in the PY-Store folder so the project commands load.

Stop reason: user asked for a clean stop after the deploy and the full local test.
Stopped: 2026-12-10 (+07)

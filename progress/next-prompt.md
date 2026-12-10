Resume PY Store (folder: P Work/PY-Store).

**Read first:** `PY-Store/CLAUDE.md`, then `node backlog/board.mjs`.

## Where things stand
- No story is in progress, and nothing is half-changed.
- All three build phases are written and tested locally:
  - P1 core
  - P2 money: COD settlement, expenses, P&L, stock report
  - P3 growth: wholesale credit, invoices, labels, Telegram alerts, public catalogue `/shop`, post-text helper
- Every story Claude owns is **In Review** (PYS-11, PYS-17 to 27), waiting for the user to try them.
- `npm test` passes. Each feature was checked through the API and with headless click-throughs in Khmer and English.
- **Never tested for real:** sending to real Telegram (only a fake local server) and a live D1 backup. Both need deployment first.
- **Local test data** in `app/.wrangler/`:
  - login: owner / secret123
  - the catalogue is switched on, with test links and a test photo
  - to start fresh: stop the server and delete `app/.wrangler/` (only with the user's OK)
- **Live:** https://store.pydigital.dev, deployed 2026-12-10. Owner created; Telegram connected.
- Nothing has been committed or deployed.

## Next items, in order
1. **PYS-9, user review:** the user tries the app locally (`cd app && npm run dev`). Fix whatever comes in through `/defect` and `/change`, and move items from In Review to Done once accepted.
2. **PYS-10, deploy: DONE 2026-12-10** (live at https://store.pydigital.dev). Old notes: waits on the user running `npx wrangler login` and pointing store.pydigital.dev (Q2) at the app. Then, **after asking**:
   - create the D1 database and the R2 bucket
   - set `database_id`
   - run the remote migrations
   - deploy
   - optionally: the Telegram bot secret, a custom domain, and a first live backup
3. **PYS-27 permissions** is built and In Review. Deploying needs remote migration 0005 as well.
4. After go-live, check Telegram alerts and the 08:00 digest against the real bot.

## Waiting on the user
- PYS-9: try the app and give feedback
- PYS-10: `npx wrangler login`, then approve the deploy
- PYS-12: choose an agent and a forwarder, and get their rates
- PYS-13: test batch of 5 to 10 products
- PYS-14: ABA business account / KHQR
- PYS-15: Facebook, TikTok and Khmer24 pages (Backlog)
- PYS-16: ask the GDT about tax registration (Backlog)
- Questions answered 2026-12-10:
  - Q1: per kg (already how the app works)
  - Q2: store.pydigital.dev
  - Q3: staff can change prices (already how the app works)
  - Q4: manage it with role permissions, which became PYS-27

## Start with
`/tracker`, then `/run`.

Stop reason: user asked for a clean stop after all planned build work was done.
Stopped: 2026-12-10 13:47 (+07)

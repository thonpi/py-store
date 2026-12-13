Resume PY Store (folder: P Work/PY-Store).

**Read first:** `PY-Store/CLAUDE.md` (now has UI rules from the owner), then `node backlog/board.mjs`.

## Where things stand
- **Live:** https://store.pydigital.dev, last deployed 2026-12-13 (version 9b72df10, PYS-44 post text with Telegram link).
  - D1 `py-store` and R2 `py-store-photos`, both APAC
  - migrations 0001–0011 applied (0011 after backup `app/backups/py-store-2026-12-13-pre0011.sql`; 0010 on 2026-12-13 after backup `app/backups/py-store-2026-12-13-pre0010.sql`; 0009 after backup `app/backups/py-store-2026-12-12-pre0009.sql`; 0008 after `py-store-2026-12-11-pre0008.sql`) (0007 on 2026-12-11, after backup `app/backups/py-store-2026-12-11.sql`)
  - owner account created
  - Telegram bot secret set and chat connected; 08:00 summary cron active
  - first live backup: `app/backups/py-store-2026-12-10.sql` (kept out of git)
- **Code:** in git at github.com/thonpi/py-store (branch `main`). The user commits and pushes.
  - Claude never adds itself to commits: no Co-Authored-By, no "Generated with".
- **Built, committed and deployed 2026-12-11:** PYS-31 to PYS-37, all In Review (live).
  - **PYS-32, USD + riel only:** yuan removed from Settings and purchases; every order keeps its own riel rate (`orders.khr_rate`).
  - **PYS-33, purchase batches:**
    - one product per batch, one line per option, entered as items + total grams + total $; per-item figures are worked out
    - batch costs (type + amount + note) can be added or removed at any time
    - cost types are their own owner list (`#/cost-types`)
  - **PYS-34, batch costing:**
    - `lots` table; the oldest batch sells first
    - each batch has its own cost and selling price
    - a late cost re-costs only that batch and its sales
    - `replayLots()` rebuilds the caches after every stock write; `ensureLots()` builds everything once after the migration
  - **PYS-31, picker:** our own option picker for every `<select>` (`public/picker.js`), with room for the arrow.
  - **PYS-35, navigation:**
    - the header and menu stay; only the page area changes
    - scroll and the search box are kept on filter changes, and filters apply as you type or choose
    - GETs are cached for 3 s
  - **PYS-36/37, UI review and owner design notes:**
    - batch screens use stacked cards on phones
    - aligned form rows (subgrid) and top-aligned table rows
    - table cells never flex
    - no overscroll gap
    - loading bar with real progress, and the page blurs while loading
    - row saves (suppliers, cost types) keep the other rows; "Save all"
    - shared components in `public/ui.js`
  - **Migration `0007_batches_usd.sql`:**
    - tested against seeded old-style data (old yuan purchase plus a stock-out): converts it to USD lines, cost lines and batches
    - the Worker builds batch balances on the first request
- **Deployed 2026-12-11 (commit 05fb467, PYS-38 In Review) + cash flow:**
  - P&L shows cash out (supplier payments by payment date + batch costs + expenses) and net cash; stock is never an expense
  - supplier payments per batch (deposit/balance, ABA/cash), owed on the dashboard; new batches can record "paid now"
  - pre-orders waiting on a batch are listed on it; Telegram message when a batch with waiting pre-orders is received
  - nightly backup to R2 `_backups/` (30 kept), list + download + "back up now" in Settings
  - migration 0008 applied live: the one existing batch got a $35 opening payment
  - **Tests, all passing:** `npm test` (8 checks); `npm run test:acceptance` (206 API + 112 screen checks), including a final pre-production audit round (edge-case scenarios + phone screen sweep, owner and staff).
- **Local dev data** in `app/.wrangler/` is test data (login owner / ownerpass1). The live site has its own data.

## Next items, in order
1. The user uses the live app with the new batches flow; fix what comes in. Every deploy, after asking: backup, `npm run db:migrate` if a new migration, `npm run deploy`.
2. **PYS-9, user review:** fix what comes in through `/defect` and `/change`; move In Review items to Done as they're accepted.
3. **Maintainability follow-up:** about 16 hand-written number inputs remain in tables in `app.js`. Move them to `numField` / shared row pieces when those screens are touched. Consider splitting `app.js` by screen.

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

- **Deployed 2026-12-12 (commits 55aba8d, 8771797), PYS-39 In Review:** public shop redesign — new brand (sales/brand), product pages `/shop?p=<id>`,
  up to 10 photos per product, show-on-shop switch, incoming batches never public, Order on Telegram (needs `shop_telegram` in Settings; not set yet).
- **Sales folder** `sales/` (not in git): posting plan, Khmer replies, brand/logo files.

- **Deployed 2026-12-13 (version 0f1e4dc5):** app in the PY Store brand (green header, bag logo); PYS-40 (delivery options per product,
  "/" choices, Send order form → shop Telegram via the bot, several shop phones, footer at bottom, 1688 link off the form,
  sticky shop header, no overscroll gap). Live shop phone set. Website orders go to the alerts chat until an orders chat is picked. Owner to do: add delivery options (Settings → Delivery options),
  tick them on products, pick the website orders chat (Settings → Telegram → "Use for website orders").

Stopped: 2026-12-13 (+07), after deploying PYS-40.

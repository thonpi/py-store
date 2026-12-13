# PY Store (ហាង ភីវ៉ាយ) — instructions for Claude Code

PY Store buys from 1688 / Pinduoduo / Taobao through an agent, ships to Phnom Penh, and sells retail
on Facebook, TikTok and Khmer24 (wholesale to local shops later). This folder holds the shop's own
management app and its backlog. It is separate from PY Digital (the rest of `P Work/`).

## Where things are
- `app/` — the web app: Cloudflare Worker (`worker/index.js`), D1 schema (`migrations/`), static UI (`public/`), tests (`test/`).
- `backlog/backlog.json` — **the only source of truth for what is planned, in progress and done.** `backlog/board.html` is generated from it by `node backlog/board.mjs`; never edit the HTML.
- `progress/next-prompt.md` — handover written by `/clean-stop`, read by `/resume-work`.

## Commands
`/board` status · `/tracker` open the board · `/run` build the next item · `/defect` file a bug ·
`/change` raise a change · `/questions` answer open questions · `/clean-stop` and `/resume-work` · `/verify` read-only audit.

## Rules that never bend
- **Khmer first.** Every UI text goes into both `km` and `en` in `app/public/i18n.js`; `npm test` fails if they differ. Customer-facing messages are Khmer.
- **Staff never see** cost, last China price, supplier, 1688 link, purchases or profit. Enforce it in the Worker, not only in the UI.
  Other staff abilities are per-person permissions (`PERMS` in `worker/index.js`, ticked in Settings → Users); a new one
  goes in `PERMS`, the `PERMS` list in `app.js` (the test checks they match) and both languages, and is checked in the Worker.
- **Stock is never stored**, only summed from `stock_movements`. Every stock change is a movement with a type and a user.
  Batches (`lots`) hold each stock-in's cost and selling price; `lots.remaining`, `order_items.unit_cost` and
  `variants.cost` are caches rebuilt by `replayLots()` from the ledger (oldest batch sells first). After any stock write,
  call `replayLots(env, variantIds)`; never set those columns by hand.
- **Money in USD and riel only** (no yuan). `៛` uses the `khr_rate` setting; every order stores the rate of its day
  (`orders.khr_rate`) and its documents use `khr(x, o.khr_rate)`.
- **Stock is not an expense.** Profit counts cost of goods when sold. Cash out = supplier payments (`purchase_payments`,
  by `paid_at`) + batch costs + shop expenses. A batch's owed = goods + costs − payments; a payment above owed is refused.
- **Backups:** the nightly cron writes an SQL dump to R2 `_backups/` (30 kept) before the morning summary; owner downloads
  them in Settings. `/photo/` never serves `_backups/`. Restore: download the file, then (after asking)
  `npx wrangler d1 execute py-store --remote --file <file>` into an empty database.
- **Never deploy, run remote D1 migrations, create Cloudflare resources or push** without asking the user first.
- **Never commit.** The user commits. No personal names or phone numbers in code or commits.
- **Never include Claude in a commit or PR:** no `Co-Authored-By: Claude`, no "Generated with Claude Code", no AI attribution of any kind.
- Keep the backlog in step with the work: `set` status when starting/finishing, `tick` sub-tasks, `log` what changed.
- The shop's name, header, titles and hashtag come from the `shop_name` setting; don't hard-code a brand.
- Schema changes go in a **new** numbered migration (`0002_….sql`); never edit an applied one.

## UI rules (design notes from the owner)
- **Brand in one place.** Colours are the brand block at the top of `style.css` (Leaf, Deep, Sun, Cream) and screens use
  the role names (`--ink`, `--accent`…), never hex codes. The logo is `bagMark()` in `ui.js`, used by the app header,
  login and the public shop. Brand guide and logo files: `sales/brand/`.
- **Shared components first.** Build forms and figures from `app/public/ui.js` (`field`, `numField`, `opt`, `kv`, `money`…);
  every `<select>` gets the app's own picker (`picker.js`) automatically. Don't hand-write a one-off box that a shared piece covers.
- **Boxes in one row line up.** Use `.fields` grids (label / box / hint rows are shared via subgrid); a hint under a box
  makes its row taller, never pushes that box out of line. In tables with inputs, cells align to the top.
- **A table cell is never a flex row**: put `<div class="row">` inside the `<td>`, not `class="row"` on it.
- **Lists of editable rows** (suppliers, cost types…) use `editableRows()`: each row saves in place, other rows keep
  what was typed, unsaved rows are marked, "Save all" saves them.
- **No full reloads.** `render()` keeps the header and menu, swaps only the page area, keeps scroll and the focused
  search box on filter changes; filters (`form#qf`) apply as you choose or type. A loading bar shows real request
  progress and the page area blurs while the next screen loads. The page doesn't bounce past its top.

## Develop
Live: **https://store.pydigital.dev** (D1 `py-store` and R2 `py-store-photos`, both APAC). After asking the user:
`npm run db:migrate` (only when there is a new migration), then `npm run deploy`, then `npm run backup`.

```
cd app && npm install && npm run dev      # http://localhost:8787 (local D1 + R2, data kept in .wrangler/)
npm test                                   # landed cost, batch replay (FIFO), phone numbers, translation parity
npm run test:acceptance                    # whole shop day on a fresh DB + every screen (port 8790, fake Telegram); run before each deploy
npm run backup -- --local                  # export the database to backups/ (without --local: the live one)
```

## Optional services
- **Telegram alerts:** token only as a secret, `npx wrangler secret put TELEGRAM_BOT_TOKEN`; the chat is picked in Settings.
  Locally: `wrangler dev --var TELEGRAM_BOT_TOKEN:x --var TELEGRAM_API:http://127.0.0.1:9999` against a fake server.
  The 08:00 summary is the cron in wrangler.jsonc (test: `--test-scheduled`, then GET /cdn-cgi/handler/scheduled).
- **Public shop** `/shop` (product page `/shop?p=<id>`): off until Settings → catalogue is ticked. Only products with
  `products.public = 1`. It may show names, photos (`product_photos`, first = cover = `products.photo_key`), the description
  (`products.notes`), retail prices and **in stock / sold out only** — never stock counts, cost, suppliers, receipts, incoming
  batches or arrival dates (also not in the post text). "Order on Telegram" opens the `shop_telegram` chat with the order written.
  No phone numbers or call buttons on the shop (PYS-43): customers reach the shop by Telegram or the Send order form.
  The Copy post text has no phone either: its contact line is the shop Telegram link (PYS-44).
  An option written "Black / White" is one variant (one price, one stock) shown as separate choices (`optionParts` in `ui.js`).
  Delivery options are the owner's list (`delivery_options`: In Phnom Penh with a time window, or To provinces), ticked per product.
  **Send order** (`POST /api/public/orders`): the Worker re-checks product, variant, price and delivery, keeps it in `web_orders`
  and sends it through the bot to `order_chat_id` (else the alerts chat); limited per phone (3 / 10 min) and per connection
  (20 / hour); a hidden `website` field traps bots. It does not create an order in the app: staff call back and enter it.
  **Shop activity** (`shop_stats`, PYS-41): anonymous daily counts per product of visit / view / chat / call / order, sent by
  `shop.js` once per kind per visit (`POST /api/public/hit`) and `order` by the Worker; no names, phones, IPs or cookies.
  Owner only: Money & reports → Online shop, a line on the product page, one line in the morning summary. Kept ~13 months.
  **Search and previews** (PYS-42): the Worker serves `/shop` itself and writes each page's title, description, Open Graph tags
  (product cover photo, else `og.png`) and schema.org Product / Store data into the HTML, under the same limits (price, in stock /
  sold out). Hidden, unknown or off: `noindex`, nothing named. `/robots.txt` and `/sitemap.xml` (public products) come from the Worker too.
  Brand files and guide: `sales/brand/` (not in git).

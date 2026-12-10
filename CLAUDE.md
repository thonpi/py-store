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
- **Money in USD** with `៛` shown from the `khr_rate` setting; China prices stay in CNY with the rate used.
- **Never deploy, run remote D1 migrations, create Cloudflare resources or push** without asking the user first.
- **Never commit.** The user commits. No personal names or phone numbers in code or commits.
- **Never include Claude in a commit or PR:** no `Co-Authored-By: Claude`, no "Generated with Claude Code", no AI attribution of any kind.
- Keep the backlog in step with the work: `set` status when starting/finishing, `tick` sub-tasks, `log` what changed.
- The shop's name, header, titles and hashtag come from the `shop_name` setting; don't hard-code a brand.
- Schema changes go in a **new** numbered migration (`0002_….sql`); never edit an applied one.

## Develop
Live: **https://store.pydigital.dev** (D1 `py-store` and R2 `py-store-photos`, both APAC). After asking the user:
`npm run db:migrate` (only when there is a new migration), then `npm run deploy`, then `npm run backup`.

```
cd app && npm install && npm run dev      # http://localhost:8787 (local D1 + R2, data kept in .wrangler/)
npm test                                   # landed cost, phone numbers, translation parity
npm run test:acceptance                    # whole shop day on a fresh DB + every screen (port 8790, fake Telegram); run before each deploy
npm run backup -- --local                  # export the database to backups/ (without --local: the live one)
```

## Optional services
- **Telegram alerts:** token only as a secret, `npx wrangler secret put TELEGRAM_BOT_TOKEN`; the chat is picked in Settings.
  Locally: `wrangler dev --var TELEGRAM_BOT_TOKEN:x --var TELEGRAM_API:http://127.0.0.1:9999` against a fake server.
  The 08:00 summary is the cron in wrangler.jsonc (test: `--test-scheduled`, then GET /cdn-cgi/handler/scheduled).
- **Public catalogue** `/shop`: off until Settings → catalogue is ticked. It may show names, photos, retail prices and
  in-stock / pre-order / sold-out only — never stock counts, cost, suppliers or receipts.

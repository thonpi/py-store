# PY Store — ហាង ភីវ៉ាយ

The shop's management app (stock, China purchases with landed cost, incoming shipments with ETA,
pricing, orders, customers) and its backlog.

| Folder | What |
| --- | --- |
| `app/` | The web app (Cloudflare Worker + D1 + R2). See `CLAUDE.md` → Develop. |
| `backlog/` | `backlog.json` (the plan) and `board.html` (Jira-style board, generated). |
| `progress/` | Handover between work sessions. |
| `sales/` | Selling: posting plan, chat replies, product photos, Khmer24 and TikTok posts. Not in git (stays on this Mac). See `sales/README.md`. |

Open the board: `node backlog/board.mjs && open backlog/board.html`, or `/tracker` in Claude Code
opened in this folder.

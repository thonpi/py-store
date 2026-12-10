---
description: Resume from progress/next-prompt.md, written by /clean-stop
---

1. **Read `PY-Store/CLAUDE.md` and `progress/next-prompt.md` in full.** If the handover is missing, say so and rebuild the picture from `node backlog/board.mjs`.
2. **Check the handover against reality:** run `node backlog/board.mjs` and `cd app && npm test`. If anything differs from the file, say what changed and trust the files on disk over the handover.
3. **Show the board:** `open backlog/board.html`, and add a log line `node backlog/board.mjs log "Session resumed"`.
4. Show the **"Waiting on the user"** list in one short block, as a reminder. Don't act on any of it without their go.
5. Mention how many questions are open (the user answers them with `/questions` when they choose; open questions don't block other work).
6. Continue with `/run` from the handover's next item, unless $ARGUMENTS says otherwise (e.g. "only review").

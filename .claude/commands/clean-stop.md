---
description: Stop cleanly and save a paste-ready resume prompt to progress/next-prompt.md
---

Bring the work to a clean stop so a fresh session can continue with `/resume-work`. $ARGUMENTS may say why (e.g. "usage limit", "end of day"); record it.

1. **Finish or park the current edit.** Don't leave a file half-changed. If a story is mid-way, leave it `In Progress` and tick only the sub-tasks that are really done.
2. **Stop the local dev server** if one is running in the background.
3. **Update the board:** statuses and sub-tasks as they truly are, plus a log line: `node backlog/board.mjs log "Clean stop: <reason>"`. Run `node backlog/board.mjs` to regenerate.
4. **Write `progress/next-prompt.md`**, overwriting it, paste-ready and self-contained:
   - `Resume PY Store (folder: P Work/PY-Store).`
   - **Read first:** `PY-Store/CLAUDE.md`, then `node backlog/board.mjs`.
   - **Where things stand:** the story in progress and its next unticked sub-task; anything changed but not yet verified, and why.
   - **Next 3–5 items** in order, with what each waits on.
   - **Waiting on the user:** every item owned by You that isn't Done, plus open questions.
   - **Start with:** `/tracker`, then `/run`.
   - The stop reason and a timestamp.
5. **Reply in a few lines:** stopped cleanly (or what's unfinished and why), where the prompt is, and what is waiting on the user. Deploy nothing.

---
description: Pick up the next backlog item (or the one named) and build it, keeping the board up to date.
argument-hint: [PYS-key, or how many items to do; default one]
---

$ARGUMENTS

1. **Pick.** If a key was given, use it. Otherwise run `node backlog/board.mjs next`. Bugs come before stories. Skip anything owned by **You** (the user) or whose `depends_on` isn't Done. If nothing is ready, say what it waits on and stop.
2. **Mark it started:** `node backlog/board.mjs set <KEY> "In Progress"`.
3. **Build it** in `app/` under the rules in `PY-Store/CLAUDE.md`. Tick each sub-task as it is finished: `node backlog/board.mjs tick <KEY> <n>`. Add a sub-task to `backlog.json` if the work turns out bigger.
4. **Verify** before calling it done: `cd app && npm test`, then run the app locally (`npm run dev`) and exercise the changed API/screens. A step you couldn't verify stays unticked, and you say so.
5. **Finish:** set the story to `In Review` if the user should try it, or `Done` if it's internal and fully verified. Add a log line: `node backlog/board.mjs log "<KEY>: what changed"`.
6. **Stop and report** in a few lines: what was built, how it was verified, what the user should try, what's next.

Stop and ask instead of guessing when the story needs a decision only the user can make: put it in `questions` in backlog.json, with a suggested answer, and carry on with the parts that don't depend on it.
Never deploy, push or touch Cloudflare without asking first.

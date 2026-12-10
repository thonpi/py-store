---
description: File a bug in the backlog: asks for the steps and what you expected, then adds it as a High-priority To Do.
---

The user is reporting a bug: **$ARGUMENTS**

1. **Check it really is a bug.** If the app does what its story says and the user wants something different, it's a **change**: say so and use `/change` instead.
2. If anything is missing, ask for it **in one message**: the screen, the steps, what happened, what they expected, and phone or computer. If they already gave enough, don't ask.
3. Add it: `node backlog/board.mjs add <epic> bug "<short title>" "<steps · actual · expected>"`, choosing the epic that owns the screen (P1 for anything built so far).
4. Reply with the new key and one line on when `/run` will pick it up. Bugs go first. Don't fix it in this command.

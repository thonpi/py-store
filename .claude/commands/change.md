---
description: Raise a change request: something the app should do differently or newly, added to the backlog.
---

The user wants a change: **$ARGUMENTS**

1. **Check the routing.** If the app already promises this behaviour and doesn't deliver it, it's a **bug**: use `/defect`.
2. Write the change **as the app should behave afterwards**, not as the complaint. If it is unclear, ask once, in one message.
3. Add it: `node backlog/board.mjs add <epic> change "<title>" "<behaviour after the change>"`. Pick the epic by what it touches: P1 (core), P2 (money), P3 (growth), OPS (outside the app).
4. If it changes a story that is already planned, say which one in the description.
5. Reply with the key and where it sits in the order. Don't build it here; `/run` does.

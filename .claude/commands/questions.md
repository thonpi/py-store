---
description: Put every open backlog question to the user through the dialog, each with a suggested answer, and record the answers
allowed-tools: Bash(node backlog/board.mjs questions), Bash(node backlog/board.mjs answer*)
---

Open questions right now:

!`node backlog/board.mjs questions`

1. If the list is empty, say so in one line and stop.
2. Ask them through the question dialog, four per dialog, in Q order. Make each question stand on its own: which story it is about and what the answer changes. The first option is the `suggested` answer, marked "(Recommended)". Add a second real alternative where one exists.
3. Record each answer: `node backlog/board.mjs answer <Q-id> "<answer in the user's words>"`.
4. If an answer changes planned work, update that story in backlog.json (description, sub-tasks, status) and say so.
5. Reply in two lines: how many were answered and which ones changed something.

$ARGUMENTS, if given, limits the run (e.g. `Q2`).

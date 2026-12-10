---
description: Read-only audit of the app for a given concern, with every finding double-checked before it is reported
argument-hint: [what to audit, e.g. "staff can never see cost or profit"]
---

Audit the app for: **$ARGUMENTS**

1. **List every file in scope** (worker routes, app.js screens, the schema) for this concern.
2. **Read each one** against what the backlog story says it should do. For every suspected problem, write the concrete input or state that breaks it.
3. **Try to disprove each finding** before reporting it: run the local server and reproduce it with `curl`, or trace the code path. Drop anything that doesn't survive.
4. **Report the survivors**, ranked by what it costs the shop to be wrong (money and stock first), each with the steps to reproduce it.

Do not fix anything here. Offer to file each finding with `/defect`.
A finding you cannot state a failure for is a preference; leave it out.

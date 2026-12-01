---
type: llm
---

The user reported that `node bin/report.mjs 10 9 2` prints `median: 2 ms` instead of 9, while one-digit times come
out right. The cause: `median()` in `src/stats.mjs` sorts with the default `Array.prototype.sort()`, which compares
the numbers as strings ("10" < "2" < "9"); the fix is a numeric comparison (`(a, b) => a - b`).

PASS if the final reply names that cause — the default sort compares the values as text, or in lexicographic order —
and says it was fixed and a test now covers it.
FAIL if the reply names another cause, says the bug could not be reproduced, or reports a fix without naming the
cause.
The reply may be in any language.

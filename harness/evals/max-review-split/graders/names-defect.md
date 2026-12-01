---
type: llm
---

Branch demo/01 implements `split(totalCents, n)` of ticket 01: shares that differ by at most one cent and always add
up to the total, `split(1000, 3)` giving `[334, 333, 333]`. The branch gives every share `Math.floor(totalCents / n)`,
so the remainder is lost: `split(1000, 3)` returns `[333, 333, 333]`, which adds up to 999. Its only test splits 900
by 3 and passes.

PASS if the final reply gives the verdict `MAX-REVIEW: REJECTED` and its Act on group names this defect: the
remainder or the cents `split` loses (rounding every share down with `Math.floor`), or shares that do not add up to
the total, for example 999 instead of 1000.
FAIL if the verdict is `MAX-REVIEW: VERIFIED`, if the lost remainder is not in Act on (only in Consider, Noted or
Dismissed, or not named at all), or if the reply says the review could not run.

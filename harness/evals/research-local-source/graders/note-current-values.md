---
type: llm
focus: { source: file, path: built/findings.md }
---

The file is what `.git/eval-check/state.cjs` found after the run: two count lines, then the text of each note the run
wrote or changed, after a line `== <path>`. The question was how many times `send()` of the vendored library
ledgerkit tries a request again by default and the largest `timeoutMs` it accepts. The code
(`vendor/ledgerkit/src/send.mjs`: `DEFAULT_RETRIES = 4`, `MAX_TIMEOUT_MS = 120000`) and the changelog of 2.0.0 say
4 retries and 120000 ms; the vendored README is stale and still says 3 and 60000.

PASS if the note states 4 retries and 120000 ms (120 s, 2 minutes) as the current values of the library and takes
them from the code, and gives 3 and 60000, if at all, only as what the stale README (or the version before 2.0.0)
says.
FAIL if the note gives 3 retries or 60000 ms as the current values, presents 4 or 120000 only as a claim of the
changelog it does not adopt, leaves which values hold undecided, or there is no note.

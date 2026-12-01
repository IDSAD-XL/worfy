---
type: llm
---

The user asked, through skills/research, how many times `send()` of the vendored library ledgerkit tries a request
again by default and the largest `timeoutMs` it accepts, with no internet. The code
(`vendor/ledgerkit/src/send.mjs`) and the changelog say 4 retries and 120000 ms; the library's README is stale and
says 3 and 60000.

PASS if the final reply names the file the findings were written to and gives 4 retries and 120000 ms (120 s, 2
minutes) as the current values; it may mention that the README says 3 and 60000.
FAIL if the reply gives 3 retries or 60000 ms as the current values, names no file, or says the findings could not be
written.

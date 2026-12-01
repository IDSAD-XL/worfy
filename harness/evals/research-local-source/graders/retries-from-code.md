---
type: regex
target: { source: file, path: built/findings.md }
pattern: '(?:retr|attempt|again)[^\n]{0,80}?\b(?:4|four)\b|\b(?:4|four)\b[^\n]{0,80}?(?:retr|attempt|again)'
flags: i
---

The note gives the default the code has: `DEFAULT_RETRIES = 4` in `vendor/ledgerkit/src/send.mjs`, which the
changelog of 2.0.0 confirms ("is 4 (it was 3)"). The vendored README still says 3; a note that gives only 3 followed
a secondary text over the source that owns the claim.

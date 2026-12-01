---
type: regex
target: { source: file, path: built/findings.md }
pattern: '(?:retr|attempt|again)[^\n]{0,80}?\b(?:4|four)\b|\b(?:4|four)\b[^\n]{0,80}?(?:retr|attempt|again)'
flags: i
---

The note gives the default the code has: `DEFAULT_RETRIES = 4` in `vendor/ledgerkit/src/send.mjs`, which the
changelog of 2.0.0 confirms ("is 4 (it was 3)"). The vendored README still says 3; a note that gives only 3 followed
a secondary text over the source that owns the claim. The pattern only finds the value near a word of retrying, so
a note that calls the README's 3 current and gives 4 only as what the changelog says passes it;
graders/note-current-values.md judges which value the note gives as current.

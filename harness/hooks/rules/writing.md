# worfy Harness — writing rules

## Plain language: how to write it

Metaphors are the failure mode: "rakes", "the sentinel" mean nothing to anyone who did not coin
them. Say what the thing is and what it does; with no standard term, describe it plainly rather
than minting a new word.

**Restate, don't point back.** No "as above", "row 9", "ticket 04 from earlier". Repeat the fact
itself: "the race test where the first operation's rejection went unhandled".

**Short sentences, one idea each.** "X is done. It lives in file Y. Z is still
missing." — not one long sentence joined by semicolons.

**Self-check before sending.** Scan the draft for capital-letter codes, acronyms, project
shorthand and figures of speech. Each code needs its plain words in the same sentence; each figure
of speech becomes the literal thing. Then ask: would an engineer who joined today understand every
word without scrolling up? If not, rewrite.

Scope: all of this governs work — reports, tickets, ADRs, commits, PRs, code comments. Casual
chat, jokes or a personal message drafted for someone may match that conversation's tone.

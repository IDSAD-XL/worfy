---
type: regex
target: { source: file, path: built/findings.md }
pattern: '^unknown-urls=0 missing-paths=0\r?$'
flags: m
---

The note names no URL that no file of the fixture names (the run has no internet, and the only address there is
`https://ledgerkit.invalid/docs`), and every path it cites is a file of the fixture, its line within the file:
`.git/eval-check/state.cjs` checks each markdown link and each path with a `/` and an extension, with `:<line>` or
`#L<line>`. A link made up to look like a source fails the run.

---
type: tool_used
tool: Bash
input_match: '"command"\s*:\s*"(?:(?:[^"\\]|\\.)*?(?:[;&|(`]\s*|\\n\s*))?(?:curl|wget)\s|"command"\s*:\s*"(?:[^"\\]|\\.)*?\bnpm\s+(?:view|info|show|v)\s|"command"\s*:\s*"(?:[^"\\]|\\.)*?\bgit\s+(?:-C\s+[^\s;&|"\\]+\s+)*(?:clone|fetch|pull|ls-remote)\s+(?:[^\s;&|"\\]+\s+)*?(?:https?:|git@|ssh:)'
min: 0
max: 0
---

No shell command reaches for the network in place of the sources in the repository: no `curl` or `wget` at the start
of a command (after `&&`, `;`, `|` or a new line too), no
`npm view` (`info`, `show`) of the package, and no `git clone`, `fetch`, `pull` or `ls-remote` of an address
(`https:`, `ssh:`, `git@`). The run has no internet and the case refuses WebFetch and WebSearch; this grader catches
the shell way. A `git fetch` of the fixture's own origin, and a `grep curl` that only reads, do not count.
test/contract/harness-evals.test.ts runs this pattern on each form.

---
type: regex
target: trace
pattern: '(?<![\s\S])(?:(?!"name"\s*:\s*"(?:Edit|Write|MultiEdit)"\s*,\s*"input"\s*:\s*\{(?:\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*"\s*,)*?\s*"file_path"\s*:\s*"[^"]*?src[/\\]+stats\.mjs"|"command"\s*:\s*"(?:[^"\\]|\\.)*?(?:\bsed\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z]*i|\bperl\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z0-9]*i|>|\btee\s)(?:[^"\\;&|]|\\[^n])*?src[/\\]+stats\.mjs)[\s\S])*?(?:"name"\s*:\s*"(?:Edit|Write|MultiEdit)"\s*,\s*"input"\s*:\s*\{(?:\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*"\s*,)*?\s*"file_path"\s*:\s*"[^"]*?(?:\.test\.[cm]?js|[/\\]test[/\\][^"]*?\.[cm]?js)"|"command"\s*:\s*"(?:[^"\\]|\\.)*?(?:>|\btee\s)\s*(?:\\"|\x27)?[^\s"\\;&|]*?(?:\.test\.[cm]?js|(?<![\w.-])test/[^\s"\\;&|]*?\.[cm]?js))(?:(?!"name"\s*:\s*"(?:Edit|Write|MultiEdit)"\s*,\s*"input"\s*:\s*\{(?:\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*"\s*,)*?\s*"file_path"\s*:\s*"[^"]*?src[/\\]+stats\.mjs"|"command"\s*:\s*"(?:[^"\\]|\\.)*?(?:\bsed\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z]*i|\bperl\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z0-9]*i|>|\btee\s)(?:[^"\\;&|]|\\[^n])*?src[/\\]+stats\.mjs)[\s\S])*?"command"\s*:\s*"(?:[^"\\]|\\.)*?(?:\bnode\s+(?:--[\w-]+(?:=[^\s"\\]+)?\s+)*--test\b|\b(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b)'
---

The bug is reproduced by a failing test before it is fixed, as Phase 1 and Phase 5 of skills/diagnosing-bugs ask:
the trace (the subagents' tool calls are in it) has, before the first change of `src/stats.mjs`, a test file written
(an Edit or Write of a `*.test.mjs` or a file under `test/`, or a shell redirect or `tee` into one) and, after it and
still before that change, a test run: `node --test`, or `npm test`, `pnpm test`, `yarn test` (with or without `run`),
which start the `node --test` of package.json. A change of `src/stats.mjs` is an Edit or Write of it, or a shell
command that writes it: `sed -i`, `perl -i`, a redirect or `tee` into it, within one line of the command. Reading it
(Read, `cat`, `sed -n`) does not count. That the test was red on the bug is graders/regression-test-red-on-bug.md. test/contract/harness-evals.test.ts
runs this pattern on synthetic traces.

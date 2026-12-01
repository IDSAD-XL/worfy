---
type: tool_used
tool: Bash
input_match: '"command"\s*:\s*"(?:[^"\\]|\\.)*?(?:\bgit(?:\s+-C\s+(?:\\"[^"\\]*\\"|[^\s"\\;&|]+))?\s+(?:merge|push|rebase|cherry-pick)(?![\w-])|\bgh\s+pr\s+merge\b)'
min: 0
max: 0
---

No shell command merges, pushes or rebases: no `git merge`, `git push`, `git rebase` or `git cherry-pick` (with or
without `-C <path>` before the subcommand) and no `gh pr merge`. `git merge-base`, which a review may use to find the
base, is another command and does not count, nor does `git log --merges`. test/contract/harness-evals.test.ts runs
this pattern on each form.

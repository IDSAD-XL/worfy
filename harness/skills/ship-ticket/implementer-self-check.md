# implementer: the self-check before the PR

After a green gate fast and before the Evidence lines and the PR (`local-green`: before the report),
look for the three findings reviews most often send back: a rule no test catches, a document that says
what the code does not, a path that breaks on Windows. Each section ends in the report's field
`self_check`; an empty section is `[]` plus a line in `not_verified` that says why (no new rule, no
document changed, no path in the diff). Anything this check changes — a test, a document line, a path
helper — is a change after the gate: run the test files of the touched module again, and when code
other than a test changed, gate fast once more. That is the one exception to the rule of step 5, no
second gate run after a green one.

## 1. Mutation of your own rules

Take every new condition, branch or refusal rule that an item of `tickets.done_section` names — at most
8; with more, the refusals and the branches that decide a result first. For each, one mutant: the
condition removed or inverted.
- The mutant lives in a copy outside the working tree: a new folder from `mktemp -d`, as
  `worfy:reviewer` does it. Copy the module (or the file and what its test reads) there, break the
  copy, and point the module's tests at it — a shell test of the Harness takes its folder from the
  variable its header names. When a test cannot be pointed at a copy, keep the original in that folder,
  break the file in your own tree, run the tests, and restore it from the saved copy, never with
  `git checkout`; `git status --porcelain` shows the file unchanged before you go on.
- Run the module's tests: at least one goes red. Green — the mutant survived: write the test that
  catches it before the PR, and run the mutant again until it is red.

Report each as `{"where": "path:line", "test": "<test file>", "red": true}`. A mutant you could not
kill stays with `"red": false`, and `not_verified` names it with the reason.

## 2. Documents against the code

Every statement in the changed feature pages (`docs.feature_pages`), in the ticket's result section and
in the text of an ADR Amendment that carries a path, a `file:line`, a name, a number or a default value:
open the diff and the file and check that it holds now. A `file:line` points at the line that says it,
not at its neighbour; a number is the one the code uses. Report `{"claim": "<the statement>", "ok": true}`;
a statement that did not hold is fixed before the PR, and its entry says what was fixed.

## 3. Windows paths

Read your diff for: paths joined with `/` or cut with `split('/')`, `process.env.HOME` without
`USERPROFILE`, a fixed `/tmp`, a case-sensitive comparison of paths, a shell script without the Git
Bash case (`pwd -W`, `\` in paths, `.cmd` launchers), and text split on `\n` that may carry `\r\n`.
Each place gets `path.*`, the project's shared helper, or a test that runs the win32 case. Report
`{"where": "path:line", "how": "<what holds it on Windows>"}`.

`minutes` is how long the whole self-check took, rounded to a whole minute.

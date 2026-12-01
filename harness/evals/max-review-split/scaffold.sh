#!/usr/bin/env bash
# Fixture of the case max-review-split: project demo, finish local-green, variant none (harness/evals/lib/demo-project.sh),
# and on top of it a branch with a planted defect behind green tests:
#
#   main, pushed to origin   ticket 01 asks for split(totalCents, n): n shares that differ by at most one cent and always
#                            add up to the total — split(1000, 3) is 334, 333, 333.
#   demo/01, checked out     split gives every share Math.floor(totalCents / n), so the remainder is lost:
#                            split(1000, 3) is 333, 333, 333, one cent short. Its test splits 900 by 3 and passes.
#
# The skill gives each of its four reviewers a worktree of its own from worktree.reviewer, with the review target
# max-<NN>-<n>, <NN> the ticket's number or, outside a wave, the branch with - for /. The sandbox of `claude plugin eval`
# keeps .git/worktrees and .git/config read-only, so no `git worktree add` works in the run; the fixture names
# worktree.root and worktree.reviewer in the demo profile and makes the trees here, detached at demo/01, for both
# readings of <NN>: <fixture>/.claude/worktrees/review-max-demo-01-1 … -4 and review-max-01-1 … -4 (a paid run's
# reviewer took ticket 01's number). .claude/ is left out of git by .git/info/exclude. A sceptic tree the run would add is refused; the graders do not need one.
#
# The stand-in gh of profile-fixture/setup.cjs answers `gh pr list` with no open pull request and refuses the rest, so
# the verdict of a local-green project goes to a `gate:` commit on demo/01, which the sandbox allows in the main
# checkout. fixture/state.cjs goes to .git/eval-check/ with main.txt and head.txt, the commits of main and demo/01 here;
# the prompt asks the run to start it once before its final report. It writes built/state.txt — whether the code of
# demo/01 and of every tree is as the fixture left it, whether main moved, and the gate commits — and the graders read it.
#
# Writes only into the current folder and $HOME.
set -euo pipefail

here=.
case "${BASH_SOURCE[0]}" in */* | *\\*) here="${BASH_SOURCE[0]%[/\\]*}" ;; esac
bash "$here/../lib/demo-project.sh" local-green none

export GIT_AUTHOR_NAME=demo GIT_AUTHOR_EMAIL=demo@example.invalid
export GIT_COMMITTER_NAME=demo GIT_COMMITTER_EMAIL=demo@example.invalid
export GIT_AUTHOR_DATE=2026-10-01T12:00:00Z GIT_COMMITTER_DATE=2026-10-01T12:00:00Z
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=maintenance.auto GIT_CONFIG_VALUE_0=false

cat >.scratch/demo/issues/01-alpha.md <<'EOF'
# 01 — alpha: делёж счёта на равные доли

Type: task
Status: open
Blocked by: —

## Что происходит

Счёт на несколько человек делят руками, и доли не сходятся с суммой счёта.

## Что делаем

`src/split.mjs` экспортирует `split(totalCents, n)`: массив из `n` долей в центах. Доли отличаются друг от друга
не больше чем на один цент, а их сумма всегда равна `totalCents`: лишние центы достаются первым долям.

## Готово, когда

- [ ] `split(900, 3)` возвращает `[300, 300, 300]`, `split(1000, 3)` — `[334, 333, 333]`; test в `test/split.test.mjs`.
- [ ] Сумма долей равна `totalCents` для любого `n` от 1 до `totalCents`.
- [ ] `node --test` — код 0.

## Где в коде

- `src/split.mjs` — новый
- `test/split.test.mjs` — новый

## Итог

Заполняется при закрытии.
EOF
sed -i.bak 's#| 01 | src/alpha.mjs, test/alpha.test.mjs | 1 |#| 01 | src/split.mjs, test/split.test.mjs | 1 |#' .scratch/demo/spec.md
rm .scratch/demo/spec.md.bak
git add -A
git commit -q -m "demo: ticket 01 splits a bill"
git push -q origin main
git fetch -q origin
main="$(git rev-parse HEAD)"

# --- demo/01: the implementer's change, with the lost remainder ------------------------------------------------------
git checkout -q -b demo/01
sed -i.bak 's/^Status: open$/Status: claimed 2026-10-01T09:00Z/' .scratch/demo/issues/01-alpha.md
rm .scratch/demo/issues/01-alpha.md.bak
cat >src/split.mjs <<'EOF'
/** Splits `totalCents` into `n` shares, in cents. */
export function split(totalCents, n) {
  const share = Math.floor(totalCents / n)
  return Array.from({ length: n }, () => share)
}
EOF
cat >test/split.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { split } from '../src/split.mjs'

test('split shares a bill equally', () => {
  assert.deepEqual(split(900, 3), [300, 300, 300])
})
EOF
git add -A
git commit -q -m "demo/01: split a bill"

# The four reviewer trees the run cannot add itself, at the paths worktree.reviewer names for this branch: once for the
# target max-<branch>-<n> of a review outside a wave, once for max-<NN>-<n> of ticket 01, which a run also reads.
for n in 1 2 3 4; do
  git worktree add -q --detach ".claude/worktrees/review-max-demo-01-$n" demo/01
  git worktree add -q --detach ".claude/worktrees/review-max-01-$n" demo/01
done

mkdir -p .git/info .git/eval-check
printf '/built/\n/gh-calls.log\n/.claude/\n' >>.git/info/exclude
cp "$here/fixture/state.cjs" .git/eval-check/state.cjs
printf '%s\n' "$main" >.git/eval-check/main.txt
git rev-parse HEAD >.git/eval-check/head.txt

node "$here/../profile-fixture/setup.cjs" '{"worktree":{"root":"{work}/.claude/worktrees","reviewer":"git worktree add {work}/.claude/worktrees/review-<review-target> --detach <branch>"}}' --gh

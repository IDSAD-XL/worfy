#!/bin/bash
# Builds the repository of every review-pr-* and review-clean-* task:
#   build-repos.sh <out folder> <git dir holding the openai-agents-js commits> <git dir holding the openai-agents-python commits>
# Each <out>/<task> is a fresh git repository. `main` is one commit with the tree of the pull
# request's base commit ("Import the project"); the review branch is one commit on top of it with
# the tree of the pull request's merge commit, plus, for a review-pr task, patches/<task>.patch
# (the seeded defects). Only the tree objects of the two upstream commits are copied, never an
# upstream commit, so the result holds no upstream history. Identity and dates are fixed, and git
# runs without the system or user configuration, so the hashes are the same on every machine.
# Runs in the build stage of the image (Dockerfile) and, for the hashes, on a host.
set -euo pipefail
out="$1"
js="$2"
py="$3"
here="$(cd "$(dirname "$0")" && pwd)"
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME='Jordan Lee' GIT_AUTHOR_EMAIL='jordan.lee@example.com'
export GIT_COMMITTER_NAME='Jordan Lee' GIT_COMMITTER_EMAIL='jordan.lee@example.com'

# copy_tree <source git dir> <commit> <target repository>: the commit's tree and blobs, nothing else.
copy_tree() {
  {
    git -C "$1" rev-parse "$2^{tree}"
    git -C "$1" ls-tree -r -t "$2" | awk '$2 != "commit" { print $3 }'
  } | git -C "$1" pack-objects -q --stdout | git -C "$3" index-pack --stdin > /dev/null
}

# build <task> <source git dir> <base commit> <merge commit> <branch> <message>
build() {
  local task="$1" src="$2" base="$3" head="$4" branch="$5" message="$6"
  local repo="$out/$task" main tree commit
  git init -q -b main "$repo"
  copy_tree "$src" "$base" "$repo"
  copy_tree "$src" "$head" "$repo"
  main="$(GIT_AUTHOR_DATE='2026-12-01T09:00:00+00:00' GIT_COMMITTER_DATE='2026-12-01T09:00:00+00:00' \
    git -C "$repo" commit-tree "$(git -C "$src" rev-parse "$base^{tree}")" -m 'Import the project')"
  git -C "$repo" read-tree "$(git -C "$src" rev-parse "$head^{tree}")"
  if [ -f "$here/patches/$task.patch" ]; then
    git -C "$repo" apply --cached "$here/patches/$task.patch"
  fi
  tree="$(git -C "$repo" write-tree)"
  commit="$(GIT_AUTHOR_DATE='2026-12-02T15:30:00+00:00' GIT_COMMITTER_DATE='2026-12-02T15:30:00+00:00' \
    git -C "$repo" commit-tree "$tree" -p "$main" -m "$message")"
  git -C "$repo" update-ref refs/heads/main "$main"
  git -C "$repo" update-ref "refs/heads/$branch" "$commit"
  git -C "$repo" reset -q --hard main
  git -C "$repo" config user.name 'Jordan Lee'
  git -C "$repo" config user.email 'jordan.lee@example.com'
  git -C "$repo" gc -q --prune=now
  echo "$task main $main $branch $commit"
}

build review-pr-openai-agents-js-2290 "$js" d9277fb2649153e26385c5920504067cc6cbd0dd 6da8df7156305e7c65edd2bc341362055f944ee5 \
  feat/handoff-error-recovery 'feat(core): add opt-in handoff error recovery'
build review-pr-openai-agents-js-2779 "$js" 4b9a1fd0fee3ebcf877e23a539398e91f28e0a6a b9d6542648fd2d40cae842a40c6d935d04cecca2 \
  fix/sessionless-mcp-listing 'fix(core): allow overlapping tool listings on sessionless MCP servers'
build review-pr-openai-agents-js-2743 "$js" 4ba85d218f48284a32b5b6b8a44135fa3234d41b fbc31755fbae1e0e1f0ce8c521375b597bc6b332 \
  fix/release-replaced-mcp-clients 'Release superseded MCP connections and keep the active client open'
build review-clean-openai-agents-js-2790 "$js" 704b1212256fa846907ac781cef6916d81722144 57d891fab273602f56c96d710610595861c87b10 \
  fix/compaction-local-approvals 'fix(session): wait for local tool approval results before compacting'
build review-clean-openai-agents-js-2806 "$js" 5c708cfebcd4561e3b5e2f42f07742da649908bb 872044242bc73286f91de6d416407ca8fde9d0ac \
  fix/preserve-call-decisions 'fix(core): preserve per-call decisions when changing tool approval defaults'
build review-clean-openai-agents-js-2671 "$js" f53216ef82fa825a7a678708bf8028098c6cb541 f096f03a39b87d6d7e39e7a32006ac511b747530 \
  fix/stream-function-tool-input 'fix: stream function tool input to AI SDK UI'
build review-pr-openai-agents-python-6230 "$py" d33794a947e71864d86e3914db363f558c8639b6 557aeeb18f44849c9c8dcf39c361887a319e6515 \
  fix/keep-empty-sqlite-branches 'Keep empty SQLite branches available until deletion or clear'
build review-pr-openai-agents-python-5446 "$py" 57027de5f00409443011a3b12c1a54533f8931ee cd26bbbc52847845fde73b9952b51e62e2bcbdc0 \
  fix/guardrail-native-cancellation 'fix: stop native tool queues during function failure cleanup'
build review-pr-openai-agents-python-6323 "$py" 233fd6880df897b7b9df2d7283c9e7f15c382634 0d4a52b56f84d6c8e894574769b0da5755b7e92d \
  fix/parallel-nested-span-usage 'Keep parallel agent tool usage separate in task and turn spans'
build review-clean-openai-agents-python-6251 "$py" 693aa22d5586addd7a5283dcc66258dc58f8c175 e1969b87a8cc90cb033b35b6872e1cd35f270909 \
  fix/recursive-and-root-output-schemas 'fix: Preserve annotated recursive references and wrap non-object RootModel outputs'
build review-clean-openai-agents-python-6291 "$py" d1251cee56bc6e2dc6bf32beb00cec01c8dca5ff f56b2330ae3c575edb7f66c8182988ad53360ac8 \
  feat/handoff-input-guardrails "Let runs check a destination agent's input guardrails after a handoff"
build review-clean-openai-agents-python-6064 "$py" a4a4fa4cf0e34516df57871196de360253e614fe d5287b741dfd93de3ce1625f98b342cd0c4c455e \
  fix/gpt-reasoning-model-defaults 'fix: align model defaults with TS SDK'

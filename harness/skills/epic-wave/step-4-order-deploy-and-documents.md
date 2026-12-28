# epic-wave, section 4: items 1-4, deploy, documents, cleanup

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

1. Ordinary PRs with code — with `merge_gate: "wave"` as a set (above); otherwise one after another,
   as `VERIFIED` verdicts arrive.
2. PRs touching paths from `F serial_merge.paths` (migrations, deploy changes) — one at a time, by
   the rule `F serial_merge.rule`. No field — "the profile requires no serial merge".
3. Production check — once, after the last code merge. Only if `F deploy` exists; if not —
   "production check skipped: the project does not deploy". How it deploys — `F deploy.how`; what
   not to run locally and which variables are needed — `F deploy.smoke`, `F deploy.env`:

The block runs whole, together with the `sha=` line: shell state does not persist between calls.
Start it in one Bash call with `run_in_background: true` and
`timeout: 7200000` and end the turn; read it at its notification. `F deploy.ci_run_check` prints the
`status` and the `conclusion` of every CI run of `$sha`, as `gh run list --commit $sha --json status,conclusion`
does: the block waits, 50 min at most, while it prints nothing or `[]` or a run is `queued`, `in_progress`, `pending`,
`waiting` or `requested`. The last output still names one of these or no run, or the session died meanwhile — start the
same call again: it only reads. A run `completed` without `success` — the deploy failed, and production
is "not verified":

```bash
sha=$(gh pr view <N> --json mergeCommit --jq .mergeCommit.oid)
n=0; until r=$(<F deploy.ci_run_check>); echo "$r"; case "$r" in (""|"[]"|*queued*|*in_progress*|*pending*|*waiting*|*requested*) [ "$n" -ge 50 ] ;; (*) true ;; esac; do n=$((n + 1)); sleep 60; done   # the check uses $sha
got=$(<F deploy.production_check>); echo "EXIT=$? commit=$got sha=$sha"
```

The expectation is `F deploy.production_expect`: a non-zero `EXIT`, an empty `commit`, or a
`commit` not equal to `$sha` — production is "not verified", and the report says exactly that. The
staging password never goes into command arguments — only the way `F deploy.production_check`
passes it.

**Deploy before close** (a `deploy` Stage in the Pipeline, section 0). A merged ticket closes
(`ticket done`, item 4) only when its merge commit is deployed: a commit that carries the deploy mark
has the merge commit among its ancestors. Who deploys and when is the project's rule (`rules.md`;
worfy: the orchestrator's `pnpm install:stable`, which marks the commit it installed). With
`environment` on the Stage the mark is a successful GitHub Deployment of that environment; without
it, the commit status `deploy` `success` — Full mode only: in Silent mode only a Deployment counts.
The block, for each merged PR, after the deploy:

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
M=<main branch>; merge=$(cd <repo> && gh pr view <N> --json mergeCommit --jq .mergeCommit.oid) || echo "PR <N>: no merge commit from gh"
env=$(node -e 'const d = JSON.parse(process.argv[1]).find((s) => s.kind === "deploy"); process.stdout.write((d && d.environment) || "")' "$(F _resolved.pipeline)")
git -C <repo> fetch -q origin "$M"; deployed=
if [ -n "$env" ]; then          # the Deployments of the environment, the newest first; the latest status of one counts
  while read -r id sha; do
    git -C <repo> merge-base --is-ancestor "$merge" "$sha" 2>/dev/null || continue
    [ "$(cd <repo> && gh api "repos/{owner}/{repo}/deployments/$id/statuses" --jq '.[0].state')" = success ] && { deployed=$sha; break; }
  done < <(cd <repo> && gh api "repos/{owner}/{repo}/deployments?environment=$env&per_page=20" --jq '.[] | "\(.id) \(.sha)"')
else                            # the commit status deploy, from the tip of the main branch down to the merge commit
  while read -r sha; do
    [ "$(cd <repo> && gh api "repos/{owner}/{repo}/commits/$sha/status" --jq '[.statuses[] | select(.context == "deploy" and .state == "success")] | length')" -gt 0 ] 2>/dev/null && { deployed=$sha; break; }
  done < <(git -C <repo> rev-list --first-parent "$merge^..origin/$M" 2>/dev/null)
fi
echo "DEPLOYED=${deployed:-none}"
```

`DEPLOYED=<sha>` — deployed: the ticket closes in item 4. `DEPLOYED=none` — not yet: the ticket stays
`claimed` with its PR merged, item 4 does not close it, and its report row says "waits for deploy";
the wave goes on, and the wave or the session that finds the ticket deployed closes it (section "How
to resume a wave").

4. The documents PR — last, after production is verified. `ticket` edits ticket files in the worktree
   where it runs, so the wave's statuses and one state-file edit per wave go on its branch.
   When `land` merges (`pr-green-ci`, tickets in the repository), the wave's edits of the tickets root —
   result sections, `ticket block` — go into the docs queue with `land --docs-add` instead (a new ticket
   file with `--docs now`)
   ("Merge with land", `step-4-land.md`), and the next flush carries them; a documents PR of its own is
   left for what lies outside the tickets root, such as the state file.
   With `local-green` there is no documents PR: each ticket's `ticket done` and result section are
   one commit on **its own branch**, made after its green `gate full`, under the lock, by the same
   block that fast-forwards the main branch (`/worfy:ship-ticket`, step 11, step 3). The wave's
   state-file edit and `ticket block` of the removed tickets ride in that commit of the wave's last
   merged ticket — while the wave still has a `VERIFIED` ticket not yet merged. If it has none (the
   last ticket was removed after the others had merged, or every ticket was removed), the wave's
   documents are one commit on the main branch, under the lock: in the tree where the main branch is
   checked out, or, when it is checked out nowhere (`single`), in a temporary worktree of the main
   branch, removed afterwards. `<main branch>` is the `MAIN=` line of the merge block. The temporary
   worktree has a fixed path in the repository's git directory, so a tree left by a session break is
   found and reused instead of being taken for the main checkout:

```bash
M=<main branch>
TMPW="$(git -C <repo> rev-parse --path-format=absolute --git-common-dir)/worfy-wave-docs"
git -C <repo> worktree prune
W=$(git -C <repo> worktree list --porcelain | awk -v b="branch refs/heads/$M" 'BEGIN { while ((getline l) > 0) { if (l ~ /^worktree /) w = substr(l, 10); if (l == b) print w } }')
if [ -z "$W" ]; then git -C <repo> worktree add -q "$TMPW" "$M" && W=$TMPW; fi
[ "$W" = "$TMPW" ] || TMPW=no
echo "TREE=$W"; echo "TEMPORARY=$TMPW"
```

   In `TREE`: `ticket block` for each removed ticket (run from `TREE`), the state file, the result
   sections. Then, still under the lock — the block commits only this epic's folder of the tickets
   root and the state file, and removes the temporary worktree whether the commit worked or not:

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
W=<TREE>; TMPW=<TEMPORARY>; E=<epic>; rc=0
DOCS=(); r=$(F tickets.root); h=$(F docs.handoff.path)
[ -n "$r" ] && [ "$r" != null ] && [ -e "$W/${r%/}/$E" ] && DOCS+=("${r%/}/$E")
[ -n "$h" ] && [ "$h" != null ] && [ -e "$W/$h" ] && DOCS+=("$h")
if [ "${#DOCS[@]}" -gt 0 ] && [ -n "$(git -C "$W" status --porcelain -- "${DOCS[@]}")" ]; then
  git -C "$W" add -A -- "${DOCS[@]}" && git -C "$W" commit -q -m "<wave documents commit message>" -- "${DOCS[@]}"; rc=$?
fi
[ "$rc" -eq 0 ] || echo "WAVE DOCS COMMIT FAILED: fix the cause (hook, signing, user.email), then both blocks again"
[ "$TMPW" = no ] || git -C <repo> worktree remove --force "$TMPW"
echo "EXIT=$rc"
```

   `EXIT=0` — the documents are on the main branch (or there was nothing to commit: a second run).
   `WAVE DOCS COMMIT FAILED` in a temporary worktree discards the prepared documents with the tree:
   prepare them again in the next `TREE`; in the main checkout they stay staged there. (Decided
   without the owner, confirm.) In Silent mode — neither, see the end of this item.
   The state file (`F docs.handoff`: `path`, `kind`, `check`) is a snapshot; its rules are in
   skill `/worfy:ship-ticket`, step 11. The wave rewrites only its own epic's lines: what is in
   progress and what waits for the owner. Do not add a block per wave; the details of the wave
   go into the result sections of its tickets. The `debt:` lines from the gate verdicts go into
   the result section of their ticket; the state file gets one line that links there. A wave that
   closes the epic sorts its debts: those worth doing become tickets of the next epic, the rest
   stay in the result sections. The closed epic leaves the other sections and becomes one line
   among the pointers to where the rest lives. The story of the wave goes into the documents PR
   description, lessons that generalize go where `F lessons` says (with `local-green` the story
   goes into the documents commit message). Run `F docs.handoff.check`, if the profile sets it,
   before push. No `docs.handoff` — "the project has no state file".
   Before the push of a documents PR the session makes by hand (not the one `land` makes: `land` runs the
   same check itself), run the privacy check of the tickets root in its tree:
   `node "${CLAUDE_PLUGIN_ROOT}/bin/evidence-check" --changed; echo "EXIT=$?"`. `EXIT=0` — push.
   `EXIT=1` — fix each finding (a placeholder in place of the value: `~`, `<host>`, `<uuid>`; a new
   screenshot gets its `scrub:` line once a person has checked it) and do not push until it is 0.
   `EXIT=2` — the check did not run: no push, and the report says so. In Silent mode the tickets root is
   outside the repository, and the check finds nothing to check.
   In Silent mode `ticket` has already written the statuses into the Workflow folder, and the state
   file, the result sections and the lessons are files there too: the repository gets no documents
   PR and no documents commit. When the Workflow folder is a git repository of its own, the wave ends
   with a local commit there, without push (the story of the wave is its message):

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@"; }
W=$(F _resolved.workflow_folder)
if git -C "$W" rev-parse --git-dir >/dev/null 2>&1 && [ -z "$(git -C "$W" rev-parse --show-prefix)" ]; then   # its own repository; no path compare: Git Bash spells C:/ and /c/
  git -C "$W" add -A . && git -C "$W" commit -q -m "<epic>: wave of tickets <NN>, <NN> — statuses, state file"; echo "EXIT=$?"
else echo "the Workflow folder is not a git repository of its own: the files are saved, nothing to commit"; fi
```


```bash
"${CLAUDE_PLUGIN_ROOT}/bin/ticket" done <epic> <NN> --pr <N>                  # for each merged ticket (with deploy in the Pipeline — each DEPLOYED one); with local-green — without --pr
"${CLAUDE_PLUGIN_ROOT}/bin/ticket" done <epic> <NN> --pr <repo>#<N> --pr <repo>#<N>   # a ticket of several repositories: one --pr per Repo: line, once all its PRs are merged
"${CLAUDE_PLUGIN_ROOT}/bin/ticket" block <epic> <NN> "$(cat <scratchpad>/block-<NN>-reason.txt)" --waits owner \
  --question "Rework or merge PR #<N> as is?" --option "$(cat <scratchpad>/block-<NN>-rework.txt)" --option "Merge as is"; echo "EXIT=$?"   # for each removed one
```

The two files, written before the command, **one line each, findings joined by `; `** — never a list:
`block-<NN>-reason.txt` — why the gate rejected it, in the docs' language; `block-<NN>-rework.txt` — `Rework: <the
gate's findings>`, in English like the question. The findings go through files because they quote commands in backticks,
which the shell would run inside double quotes. Any other code than `EXIT=0` — refused and nothing written, the ticket is
still `claimed` with no question: the message names what is wrong (an option of two lines, for one); put it right and run the command again.

A conflict with the base at any step: the implementer rebases onto the base in its own worktree
(regenerate the migration with `F numbering.migrations.generate`, do not resolve it by hand), then
the gate again, then the merge. The next PR is taken after the previous one is merged: CI runs on
the fresh merge commit. CI does not start on a PR in state `DIRTY`, and the wave's documents
commit changes ticket files, so open PRs (of the next wave, of a parallel wave, not yet merged)
become `DIRTY`. So check `mergeStateStatus` and rebase before the rework round and before waiting
for CI, not after. With `F workflow.ci` `batch` there is no CI to wait for: check `mergeable`
(`CONFLICTING` — rebase) before the rework round and before the merge.

**Cleanup after the merge.** Once a ticket's PR (and the wave's documents PR) is merged, the block below
takes the ticket's worktree and branch away, and then the verifiers' worktrees, one run for each. It runs
before the next dispatch, not at the end of the wave: a tree with its installed packages is often tens
of thousands of files, and the system's indexing and file-event services go on following every one of
them. It removes a tree only when the PR is merged, every commit of the tree and of the branch is in the
PR, and no file is left but packages and build output. A build folder counts only when git ignores all of
it, and nobody looks inside: a note or a repository of its own in there goes without a word, so keep neither
in such a folder:

```bash
R="<repo>"; W="<worktree>"; B="<branch>"; N=<N>; P=   # a verifier's tree: B=   a batch: N of the batch PR   local-green: N= and P=<main branch>
G='^!! "?(.*/)?(node_modules|\.venv|venv|__pycache__|\.[a-z]+_cache|\.cache|\.next|\.turbo|\.gradle|out|dist|build|target|coverage|test-results|playwright-report)/"?$|^!! "?(.*/)?(\.DS_Store|\.eslintcache|[^/]*\.(tsbuildinfo|pyc))"?$|^$'
S=MERGED; [ -z "$N" ] || { S=$(cd "$R" && gh pr view "$N" --json state,headRefOid --jq '.state + " " + .headRefOid'); P=${S#* }; }
if [ "${S%% *}" != MERGED ]; then echo "KEEP: PR #$N is not merged: ${S:-no answer from gh}"
elif ! git -C "$R" cat-file -e "${P}^{commit}" 2>/dev/null &&
  { [ -z "$N" ] || ! git -C "$R" fetch -q origin "pull/$N/head" || ! git -C "$R" cat-file -e "${P}^{commit}"; }
then echo "KEEP: the merged head '$P' is not in this repository"
elif ! ST=$(git -C "$W" status --porcelain --untracked-files=all --ignored=matching) || ! H=$(git -C "$W" rev-parse HEAD) ||
  ! { ST=$(printf '%s\n' "$ST" | grep -vE "$G") || [ $? -eq 1 ]; }
then echo "KEEP: $W could not be checked"
elif [ -n "$ST" ]; then echo "KEEP: $W has files that are saved nowhere else (!! means ignored by git)"; echo "$ST"
elif ! git -C "$R" merge-base --is-ancestor "$H" "$P"; then echo "KEEP: $W stands on a commit that was not merged"
elif [ -n "$B" ] && ! git -C "$R" merge-base --is-ancestor "refs/heads/$B" "$P"; then echo "KEEP: branch $B is not here or has commits that were not merged"
elif ! git -C "$R" worktree remove "$W"; then echo "KEEP: git did not remove $W"
elif [ -n "$B" ]; then git -C "$R" branch -D "$B"; fi
```

`KEEP` — look at what is there and save it: commit it to a branch of its own, or put it into the
ticket's result section. Once it is saved, or proves to be nobody's work (a build folder the list in `G`
does not name, a verifier's tree on a head from before a rebase), the tree goes by a plain
`git worktree remove <worktree>`, not a forced one, and its branch by `git branch -D <branch>`.
`node_modules` that is a symlink always gives `KEEP`, since a pattern like `node_modules/` does not cover
a link: take the link away with `rm <worktree>/node_modules` — no `-r` and no slash at the end: with
both it deletes the packages behind the link — then run the block again. A tree with an initialised submodule
always stays too (`KEEP: git did not remove`, after git's own `working trees containing submodules cannot be
moved or removed`); do not run `git submodule deinit`: it does not help, and it empties the folder before the
check. In each submodule run `git log --all --not --remotes --oneline` and
`git status --porcelain --untracked-files=all --ignored`, and save everything that is not build output;
with nothing left to save, this one case takes `git worktree remove --force <worktree>`,
then the branch as above. A tree that stays has its reason in the wave report. A
rework round's tree (`isolation: "worktree"`, section 3) leaves its own branch behind after the
agent checked the ticket branch out there: delete it too (`git branch -D worktree-agent-<id>`); a
first round's tree (section 2) the same. Such a branch stays while it has commits that neither the PR
nor the main branch has. With `local-green` the block runs after `MERGED=0` (the branch, with its documents
commit, is in the main branch by then). A
worktree stays only for a ticket removed from the wave with an open PR. An old ticket branch in a
live worktree is not litter but a false signal: worfy reads ticket status from worktree branches
too, and `claimed` from a merged branch overrides `done` on main (a board once showed "3 in work"
after the merge).

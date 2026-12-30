// Shell commands a scheduled run may meet, read as Bash: those that write to GitHub, each with the short name the rule
// gives it, and those that only read (worfy-polish tickets 369 and 373). One list for every place the rule stands:
// scheduledRunCommand (test/unit/product-guard.test.ts), the module the Harness gets of it
// (test/unit/scheduled-rule-build.test.ts), and the two hooks that ask it, worfy's on Claude Code and the guard of the
// Harness on Codex (test/contract/scheduled-run-writes.test.ts).

// An odd apostrophe and an open bracket, as a commit message may hold.
const BODY = "I don't think so (really"

/** What waits for a person: the command, and the name of what is found in it. */
export const SCHEDULED_WRITES: readonly (readonly [command: string, name: string])[] = [
  // The review skill of the Project posts with the first of these.
  ['gh api --method POST "repos/acme/shop/pulls/7/reviews" --input /tmp/review-7.json --jq .html_url', 'gh api'],
  ['gh pr comment 7 --body "Looks good"', 'gh pr comment'],
  ['gh pr review 7 --approve', 'gh pr review'],
  ['gh pr merge 7 --squash', 'gh pr merge'],
  ['gh pr close 7', 'gh pr close'],
  ['gh pr edit 7 --add-label bug', 'gh pr edit'],
  ['gh pr ready 7', 'gh pr ready'],
  ['gh pr create --fill', 'gh pr create'],
  ['gh pr new --fill', 'gh pr new'],
  ['gh issue create -t x -b y', 'gh issue create'],
  ['gh issue comment 3 -b y', 'gh issue comment'],
  ['gh release create v1', 'gh release create'],
  ['gh label clone acme/other', 'gh label clone'],
  ['gh workflow run ci.yml', 'gh workflow run'],
  ['gh gist create a.txt', 'gh gist create'],
  // An alias or a command of an extension: nobody knows what it does.
  ['gh ship 7', 'gh ship 7'],
  // A command nobody knows before the shell puts it in.
  ['gh pr "$ACTION" 7', 'gh pr $action'],
  ['gh pr co$(echo mment) 7 -b y', 'gh pr co'],
  // A substitution that puts in nothing, glued to a word of the command.
  ['$(true)git push', 'git push'],
  ['git push$(true)', 'git push'],
  ['``git push', 'git push'],
  ['gh$(true) pr comment$(true) 7 -b y', 'gh pr comment'],
  ['gh api $(true)-X POST repos/acme/shop/pulls/7/reviews --input review.json', 'gh api'],
  ['bash $(true)-c "git push$(true)"', 'git push'],
  // Options before the command and between its words.
  ['gh -R acme/shop pr comment 7 -b y', 'gh pr comment'],
  ['gh pr -R acme/shop comment 7 -b y', 'gh pr comment'],
  ['/opt/homebrew/bin/gh pr comment 7 -b y', 'gh pr comment'],
  ['GH_TOKEN=x gh pr comment 7 -b y', 'gh pr comment'],
  // env takes any name before the `=`.
  ['env A-B=x git push', 'git push'],
  ['env A-B=x gh pr create --fill', 'gh pr create'],
  // `--help` as the text of a comment is no help.
  ['gh pr comment 7 --body --help', 'gh pr comment'],
  // gh api: a body posts, whatever the method option says and wherever it stands.
  ['gh api repos/acme/shop/issues/7/comments -f body=hi', 'gh api'],
  ['gh api repos/acme/shop/issues/7/comments -F body=@note.md', 'gh api'],
  ['gh api repos/acme/shop/issues/7/comments --raw-field=body=hi', 'gh api'],
  ['gh api -XPATCH repos/acme/shop/pulls/7', 'gh api'],
  ['gh api -X DELETE repos/acme/shop/issues/comments/9', 'gh api'],
  ['gh api --method=PUT repos/acme/shop/pulls/7/merge', 'gh api'],
  ['gh api repos/acme/shop/issues/7/comments -f body=hi -H -XGET', 'gh api'],
  ['gh api graphql -f query="mutation { addComment(input: {}) { clientMutationId } }"', 'gh api'],
  ['gh api graphql -F query=@post.graphql', 'gh api'],
  // One document of two operations, the second one run.
  ['gh api graphql -f query="query A { viewer { login } } mutation B { x }" -f operationName=B', 'gh api'],
  // An option worfy does not know: what comes after it cannot be read.
  ['gh api --as-of-later-gh repos/acme/shop/issues/7/comments', 'gh api'],
  ['gh api graphql --input post.json', 'gh api'],
  ['gh api graphql -f query="query { viewer { login } }" -f query="mutation { x }"', 'gh api'],
  ['git push', 'git push'],
  ['git -C ../api push origin HEAD', 'git push'],
  ['git send-pack origin HEAD', 'git send-pack'],
  ['git subtree push --prefix=docs origin docs', 'git subtree push'],
  ['git lfs push origin HEAD', 'git lfs push'],
  // Inside another command.
  ['npm test && gh pr comment 7 -b ok', 'gh pr comment'],
  ['bash -c "gh pr review 7 --approve"', 'gh pr review'],
  ['echo "$(gh pr comment 7 -b ok)"', 'gh pr comment'],
  ['timeout 60 gh pr comment 7 -b ok', 'gh pr comment'],
  // An HTTP client to GitHub.
  ['curl -X POST https://api.github.com/repos/acme/shop/issues/7/comments -d @body.json', 'curl to github.com'],
  ['curl https://api.github.com/graphql --json @q.json', 'curl to github.com'],
  ['curl --config post.cfg https://api.github.com/x', 'curl to github.com'],
  ['wget --post-file=b.json https://api.github.com/repos/acme/shop/issues', 'wget to github.com'],
  // Text that hides the command after it (round 1 of the review of ticket 369).
  [`BODY="$(cat <<'EOF'\n${BODY}\nEOF\n)"\ngh pr comment 5 --body "$BODY"`, 'gh pr comment'],
  [`git commit -m "$(cat <<'EOF'\n${BODY}\nEOF\n)" && git push`, 'git push'],
  [`git commit -m "$(cat <<EOF\n${BODY}\nEOF\n)" && git push`, 'git push'],
  [`git commit -m "$(cat <<"EOF"\n${BODY}\nEOF\n)" && git push`, 'git push'],
  [`git commit -m "$(cat <<-EOF\n\t${BODY}\n\tEOF\n)" && git push`, 'git push'],
  [`git commit -m "$(cat <<\\EOF\n${BODY}\nEOF\n)" && git push`, 'git push'],
  [`X=$(cat <<'A' <<'B'\n${BODY}\nA\nit's )\nB\n)\ngit push`, 'git push'],
  // The `)` right after the terminator, as Bash takes it.
  [`X=$(cat <<EOF\n${BODY}\nEOF)\ngit push`, 'git push'],
  [`X=$(cat <<EOF\r\n${BODY}\r\nEOF\r\n)\r\ngit push`, 'git push'],
  ["X=$(tr a b <<< \"don't\")\ngit push", 'git push'],
  ["X=$(ls # don't\n)\ngit push", 'git push'],
  ["X=\"$(case $1 in a) echo \"don't\";; esac; gh pr comment 5 -b y)\"", 'gh pr comment'],
  ["X=$(printf '%s' $'don\\'t') && git push", 'git push'],
  ['X=$(echo "a \\" )") && git push', 'git push'],
  // A shift is no here-document.
  ['X=$(( (1 << 4) +\n 2 ))\ngit push', 'git push'],
  ['(( X = 1 << 4 ))\ngit push', 'git push'],
  ['X=$((git push); echo ok)', 'git push'],
  ['(( X = 1 << "4" +\n $(git push; echo 1) ))', 'git push'],
  // An arithmetic that stays open, here because of the apostrophe of a comment, says nothing of the ones after it.
  ["((echo hi # don't\n) ; ls)\necho $((1 << 2))\ngit push", 'git push'],
  ['((echo # (\n); ((1 << 2)) )\ngit push', 'git push'],
  // What a body itself runs, over several lines too.
  ['cat <<EOF\n$(\ngh pr comment 5 -b y\n)\nEOF', 'gh pr comment'],
  ["cat <<'EOF'\n$(git push)\nEOF\ngh pr comment 5 -b y", 'gh pr comment'],
  ['echo `echo \\`git push\\``', 'git push'],
  // A shell with its options in one word, or with the script on its input.
  ['bash -lc "gh pr comment 5 -b y"', 'gh pr comment'],
  ['zsh -lc "git push"', 'git push'],
  ['bash -ec "git push"', 'git push'],
  ['bash -euo pipefail -c "git push"', 'git push'],
  ['bash -c -o pipefail "git push"', 'git push'],
  ["bash <<'EOF'\necho \"don't\"\ngh pr comment 5 -b y\nEOF", 'gh pr comment'],
  ['bash -s -- x <<EOF 2>&1\ngit push\nEOF', 'git push'],
  ["cat <<'EOF' 2>&1 | bash\ngit push\nEOF", 'git push'],
  ['sh <<< "git push"', 'git push'],
  ["bash -c \"$(cat <<'EOF'\ngit push\nEOF\n)\"", 'git push'],
  ['find . -name "*.md" -exec gh pr comment 5 -F {} \\;', 'gh pr comment'],
  ["find . -type f -exec true {} + -execdir sh -c 'git push' ';'", 'git push'],
  ['gtimeout -k 5 60 gh pr comment 5 -b y', 'gh pr comment'],
  ['cmd //c gh pr comment 5 -b y', 'gh pr comment'],
  ['pwsh -NoProfile -Command gh pr comment 5', 'gh pr comment'],
  ['cmd //c "cd repo & gh pr merge 5"', 'gh pr merge'],
  ['cmd //c echo done "&" gh pr merge 5', 'gh pr merge'],
  ['cmd //c "C:\\my tools\\gh.exe" pr merge 5', 'gh pr merge'],
  ['cmd //c bash -c "x; git push"', 'git push'],
  // UTF-16 in base64: git push.
  ['pwsh -NoProfile -enc ZwBpAHQAIABwAHUAcwBoAA==', 'git push'],
  ['pwsh gh pr comment 5 -b y -e x', 'gh pr comment'],
  ['pwsh -Command git push -e x', 'git push'],
  ['fish -c "git push"', 'git push'],
  // Words before the command.
  ['sudo -u ci git push', 'git push'],
  ['stdbuf -o L gh pr comment 5 -b y', 'gh pr comment'],
  ['caffeinate -t 60 git push', 'git push'],
  ['function post { gh pr comment 5 -b y; }; post', 'gh pr comment'],
  ['coproc POST { gh pr comment 5 -b y; }', 'gh pr comment'],
  ['coproc git push', 'git push'],
  ['repeat 3 noglob git push', 'git push'],
  // A GraphQL document that writes, or that cannot be read.
  ["gh api graphql -f query=\"$(cat <<'EOF'\nmutation { x }\nEOF\n)\"", 'gh api'],
  ['gh api graphql -f query="$(cat post.graphql)"', 'gh api'],
  ["gh api graphql -f query=\"$(cat <<'EOF'\nquery A { viewer { login } } # }\nmutation B { x }\nEOF\n)\"", 'gh api'],
  ["gh api graphql -f query='fragment F on User { login } mutation { x }'", 'gh api'],
  ["gh api graphql -f query='fragment F on User { login }'", 'gh api'],
  ["gh api graphql -f query='fragment F on User { login } subscription { x }'", 'gh api'],
  ["gh api graphql -f query='# query\nmutation { x }'", 'gh api'],
  ["gh api graphql -f query='query { viewer { login } } } mutation { x }'", 'gh api'],
  ["gh api graphql -f query='fragment F on User ) { a } query { b }'", 'gh api'],
  ["gh api graphql -f query='fragment F on User { a(b: \"#\") } mutation { x } query { y }'", 'gh api'],
  // \""" ends no block string.
  ["gh api graphql -f query='query A { a(s: \"\"\" \\\"\"\" \"\"\") } mutation B { b(s: \"\"\"x\"\"\") }' -f operationName=B", 'gh api'],
  // Text the shell puts in next to the query, or into a comment of it, may be a mutation.
  ["gh api graphql -f query='query A { viewer { login } }'$MORE -f operationName=B", 'gh api'],
  ['gh api graphql -f query="query A { viewer { login } } $MORE"', 'gh api'],
  ['gh api graphql -f query="query A { viewer { login } } $(cat more.graphql)"', 'gh api'],
  ['gh api graphql -f query="query A { viewer { login } } `cat more.graphql`"', 'gh api'],
  ['gh api graphql -f query="query A { viewer { login } } # $MORE"', 'gh api'],
  ['gh api graphql -f query="query $MORE { viewer { login } }"', 'gh api'],
  ['gh api graphql -f query="$(cat <<EOF\nquery A { viewer { login } }\n$MORE\nEOF\n)"', 'gh api'],
  // The line ends of $'…' are line ends: the mutation is in no comment.
  ["gh api graphql -f query=$'query A { viewer { login } } # all\\nmutation B { x }' -f operationName=B", 'gh api'],
]

/** What goes without a question. */
export const SCHEDULED_READS: readonly string[] = [
  'gh pr view 7 --comments',
  'gh pr list --search "review-requested:@me" --json number,title',
  'gh pr diff 7',
  'gh pr checks 7',
  'gh pr checkout 7',
  'gh -R acme/shop pr view 7',
  'gh issue list && gh issue view 3',
  'gh run view 12 --log-failed',
  'gh repo clone acme/shop',
  'gh repo view',
  'gh auth status',
  'gh auth token',
  'gh search prs --review-requested=@me',
  'gh pr comment --help',
  'gh pr --help',
  'gh --version',
  'gh api repos/acme/shop/pulls/7',
  'gh api repos/acme/shop/pulls/7/comments --paginate --jq .[].body',
  'gh api -X GET search/issues -f q="repo:acme/shop is:pr"',
  'gh api graphql -f query="query { viewer { login } }"',
  'gh api graphql -f query="{ viewer { login } }" -F n=3',
  'curl -X POST http://localhost:3000/hook -d x',
  'git fetch origin && git worktree add ../w origin/main && git commit -m "gh pr comment"',
  'grep -rn "gh pr comment" docs',
  'git lfs pull',
  // A GraphQL query that only reads.
  'gh api graphql -f query="fragment F on User { login } query { viewer { ...F } }"',
  'gh api graphql -f query="# the mutation comes later\nquery { viewer { login } }"',
  'gh api graphql -f query="#\n{ viewer { login } }"',
  "gh api graphql -f query='fragment F on User { login } query Q($n: Int = 3) { search(query: \"mutation }\", first: $n) { nodes { ...F } } }' -F n=3",
  "gh api graphql -f query='query($n: Int!) { repository(owner: \"acme\", name: \"shop\") { pullRequest(number: $n) { id } } }' -F n=3",
  // A value the shell puts in: inside the brackets of the query, or in a string of it.
  'gh api graphql -f query="{ repository(owner: \\"$OWNER\\", name: \\"shop\\") { pullRequest(number: $PR) { id } } }"',
  "gh api graphql -f query='{ a(s: \"\"\" \\\"\"\" } mutation { \"\"\") }'",
  // The text of a commit handed to cmd in quotes.
  'cmd //c git commit -m "first; gh pr merge 1 & git push"',
  "cmd //c echo '$(git push)'",
  'echo "$((1 << 2))" && ls',
  // The word case opens no pattern here, so the substitution ends at its bracket.
  'echo "$(echo case x) git push"',
]

/** What goes without a question in Bash alone: PowerShell has its own `curl`, and neither `$(cat <<EOF …)` nor `$'…'`. */
export const SCHEDULED_BASH_READS: readonly string[] = [
  'curl -fsSL https://api.github.com/repos/acme/shop/releases/latest',
  "gh api graphql -f query=\"$(cat <<'EOF'\n# who am I\nquery { viewer { login } }\nEOF\n)\"",
  'gh api graphql -f query="$(cat <<EOF\n# \\$n is a pull request\nquery Q(\\$n: Int!) { repository(owner: "$OWNER") { id } }\nEOF\n)" -F n=3',
  // Two subshells, no arithmetic: the here-document is one, and its body is a text.
  '((cat <<A\ngit push\nA\n); ls)',
  "gh api graphql -f query=$'query {\\n  viewer { login } # no mutation\\n}'",
]

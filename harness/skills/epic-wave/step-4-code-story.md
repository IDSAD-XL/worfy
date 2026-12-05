# epic-wave, section 4: the Code story of a merge

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**The review step of the Code story** (`bin/TICKETS.md`, "Code story"). The step `What review found
and what remains` of a ticket's story is written after the merge, from the review verdict, without a
model. Before `land` runs, save the verdict of the PR's last review round through `bin/verdict` and give
its path to the PR's field `prs[].verdict` of the state file. Its source is the posted verdict with its
groups — in Full mode the PR comment, in Silent mode the last `gate:` line of the ticket file in the
Workflow folder with the group lines after it, the prefix `gate: ` dropped (`bin/verdict` would find no
verdict line behind it) and the `gate: MAX-REVIEW:` lines skipped — and under it the "could not verify"
lines of the verifier's answer `<scratchpad>/verify-<N>-answer.md` (section 3), the part of the step that
says what remains. The answer itself is not quoted: it holds what the verifier ran, with this machine's
paths. After a session break that lost the answer, the step has the posted verdict alone:

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
R="<scratchpad>/review-<N>.md"
if [ "$(F _resolved.mode)" = silent ]; then
  f=$(ls "$(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/ticket" root)"/<epic>/issues/<NN>-*.md)
  awk 'BEGIN { while ((getline l < ARGV[1]) > 0) { if (l ~ /^gate: MAX-REVIEW:/) on = 0; else if (l ~ /^gate: /) { t = substr(l, 7); on = 1 } else if (on && l == "") on = 0; else if (on) t = t "\n" l }; print t }' "$f" >"$R"
else
  gh pr view <N> --json comments --jq '[.comments[].body | select(test("^(NARROW: )?(VERIFIED|REJECTED)"))] | last // ""' >"$R"
fi
A="<scratchpad>/verify-<N>-answer.md"
[ -s "$A" ] && grep -iE 'could not verify|not verified' "$A" >>"$R"
"${CLAUDE_PLUGIN_ROOT}/bin/verdict" "$R" >"<scratchpad>/verdict-<N>.md"; echo "EXIT=$?"
```

`EXIT=1` — the PR has no verdict: leave `verdict` out, and the story gets no step. Then:

`node -e 'const fs = require("fs"), path = require("path"), [file, n, verdict] = process.argv.slice(1); const st = JSON.parse(fs.readFileSync(file, "utf8")); const pr = st.prs.find((p) => p.number === Number(n)); if (!pr) { console.error("no PR #" + n + " in " + file); process.exit(1) } pr.verdict = path.resolve(verdict); fs.writeFileSync(file, JSON.stringify(st, null, 2) + "\n")' <state file> <N> "<scratchpad>/verdict-<N>.md"; echo "EXIT=$?"`

The field is the absolute path of that file (`land` refuses a relative one, exit 1). In the documents PR
`land` appends the step last in the story `<tickets root>/<epic>/stories/<NN>-<slug>.md`, in the
story's language: the verdict quoted line by line — a line with personal data (the privacy check of the
documents PR) replaced by the note `[line <k> of the verdict is not quoted: personal data (<rules>)]` —
and fragments of the code it names. The rule of a
fragment: for each `path:<line>` or `path:<from>-<to>` of the verdict, those lines of the head the
review verified (`<head>`), found as one block in the merged head — the head `land` merged,
`prs[].result.head` of the state file — nearest to their own numbers, and quoted with the merged head's
numbers; a block the merged head does not hold (a rebase changed a line of it) is not quoted, nor is
a block with personal data, nor anything when the verified head cannot be read. Then `story-check --head
<merged head>` on the story: red — the documents PR waits red, nothing committed. The step changes no
anchor of the story: the commit that added the story to the main branch stays its anchor. A PR without
a story or without `verdict`, a story that has the step already, and a story red at the merged head
before the step get nothing.

In Silent mode `land` does not append the step and prints `review step of #N is the orchestrator's
(tickets outside the repository)`. After that run, before `ticket done`, append it yourself to the
story in the Workflow folder, in the same form: the heading `## <next step number>. <the title in the
story's language>`, the lines of `verdict-<N>.md` each after `> ` (a line with personal data as the note above), and a fragment
(`` Code: `<path>:<from>-<to>` · key lines: <from> `` and the lines in a fenced block) by the rule of
a fragment above — the numbers of the verdict are those of `<head>`, so read the lines there and give
them the numbers they have in the merged head `prs[].result.head`, never the verdict's numbers in the
merged head. Then
`"${CLAUDE_PLUGIN_ROOT}/bin/story-check" --repo <repo> --head <merged head> <story>; echo "EXIT=$?"`;
`EXIT=2` — fix the step, not the code.

**The epic story** (`bin/TICKETS.md`, "Code story" and "Ticket with code"). The story of the epic is put
together once the epic's last PR with code is merged, and it rides in the documents PR that marks that
PR's ticket done. `land` reads it when it queues that PR's documents, in the run that merges the PR, so
the orchestrator learns it holds that PR before `land` runs. Once the state file is written, before the first `land` run:

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/land" <state file> --epic-story; echo "EXIT=$?"
```

It merges nothing and writes nothing. One line per epic of the state file: `epic story of <epic> is due:
#<N> (<epic> <NN>) is its last PR with code` — every other ticket with code of the epic is `done` on the
main branch and PR `#<N>`, `VERIFIED` like every PR of the state file, is the last of the epic's open ones
in merge order; a ticket whose header says `Who: owner` (the owner's acceptance) does not count, open or
not. `is not due` — nothing to do. `EXIT=3` — the tickets could not be read: say so in the report and run
`land` without the story. When it is due, before `land`, start an agent with the `Agent` tool — a
Subagent of the orchestrator, seen on the Canvas like any other:

- its input: the stories of the epic's PRs, `<tickets root>/<epic>/stories/*.md` (the last PR's story on
  its head `<head>`), the epic's `spec.md`, the saved verdicts `<scratchpad>/verdict-<N>.md`, and the
  epic's PRs with their heads (`epic-status --json` gives each done ticket's `pr`, `gh pr view <N> --json
  headRefOid` its head; the head must be in the checkout: `git -C <repo> fetch origin pull/<N>/head`);
- its output: `<scratchpad>/epic-story-<epic>.md`, an epic story by `bin/TICKETS.md` (`Kind: epic`,
  `Language:` `F language.reports`): `Start`, one chapter per PR with five to ten main steps over the
  whole story, the step `Seams between tickets` with one item per handoff (from which ticket, to which,
  what was handed over, `done: yes` or `done: no — <why>`), `Summary`, `Check`, and `Check yourself` with
  two or three questions. A PR without a story (merged before its epic wrote stories) — the agent reads
  its diff and says in `Start` which chapters come from a diff;
- its check before handing the file over: `"${CLAUDE_PLUGIN_ROOT}/bin/story-check" --repo <repo>
  --pr-head <N>=<head>… <story>; echo "EXIT=$?"`, one `--pr-head` per chapter. `EXIT=2` — the agent fixes
  the story; without a green check the state file gets no `files`.

Then give the ready file to that PR in the field `prs[].files` of the state file:

`node -e 'const fs = require("fs"), path = require("path"), [file, n, epic, story] = process.argv.slice(1); const st = JSON.parse(fs.readFileSync(file, "utf8")); const pr = st.prs.find((p) => p.number === Number(n)); if (!pr) { console.error("no PR #" + n + " in " + file); process.exit(1) } pr.files = [{ path: epic + "/story.md", from: path.resolve(story) }]; fs.writeFileSync(file, JSON.stringify(st, null, 2) + "\n")' <state file> <N> <epic> "<scratchpad>/epic-story-<epic>.md"; echo "EXIT=$?"`

`path` is relative to the tickets root, `from` the absolute path of the ready file (`land` refuses
anything else, exit 1). `land` copies it to `<tickets root>/<epic>/story.md` in the same documents PR as
that ticket's `Status: done`, before the privacy check `evidence-check`: red — the documents PR waits
red and nothing is committed or pushed, as with the Evidence lines; fix the story and run `land` again on
the same file. The story waits while another PR of the epic in the state file is not merged: the
documents PR waits with it (`the files of #N wait for #M of epic <epic>, not merged yet`), and the next
`land` run after that PR merges puts it. The same bytes already on the main branch are left as they are;
a different `story.md` there, or a symbolic link on the path, is never overwritten: the documents PR waits
red — change that story by a PR of its own, or take it out of `files` of the state file and run `land` on
that state file again (a queued entry is built again from it). In Silent mode there is no documents PR: `land` copies the file into the
Workflow folder, `<epic>/story.md` there, by the same rules, and prints `<epic>/story.md of #N written
into the tickets outside the repository`, or `files of #N wait: <reason>`.

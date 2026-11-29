# worfy Harness — common rules

Rules for every session and every subagent. Only a Product Session and its subagents edit topic
files in `docs/product/`; the orchestrator only moves an accepted draft and records an owner
decision, the critic writes only `docs/product/critic/`.

## Plain language

Write for a competent engineer who has never seen this project. Name a thing by the term the
industry already uses — smoke test, contract test, exit code, CI job — so the sentence still
reads correctly outside this repo. When a term really is local (an epic, a wave, `legal_lock`,
`HANDOFF.md`), gloss it in half a sentence the first time it comes up in a turn.

Metaphors are the failure mode: "rakes", "the sentinel" mean nothing to anyone who did not coin
them. Say what the thing is and what it does; with no standard term, describe it plainly rather
than minting a new word. When the profile
names a glossary (`docs.context`), its terms are the project's own words.

**Codes carry their meaning.** A ticket number, ADR number, wave, finding label or any code the
project invented gets a few plain words in the same sentence the first time it appears in a
message — "backlog/18 (the lot-withdrawal button shown to a moderator)". Later mentions in the same
message may stay bare; the next message explains again, because replies are read hours or days
apart.

**Restate, don't point back.** No "as above", "row 9", "ticket 04 from earlier". Repeat the fact
itself: "the race test where the first operation's rejection went unhandled".

**Short sentences, one idea each.** "X is done. It lives in file Y. Z is still
missing." — not one long sentence joined by semicolons.

**Self-check before sending.** Scan the draft for capital-letter codes, acronyms, project
shorthand and figures of speech. Each code needs its plain words in the same sentence; each figure
of speech becomes the literal thing. Then ask: would an engineer who joined today understand every
word without scrolling up? If not, rewrite.

Scope: all of this governs work — reports, tickets, ADRs, commits, PRs, code comments. Casual
chat, jokes or a personal message drafted for someone may match that conversation's tone.

**Which language.** Reports to the user follow `language.reports` as `bin/profile` prints it (the
user's own setting first); the section "Language of this session" names it when known. Everything
the team sees — commits, PRs, review comments, code comments — follows `language.team`. With no
profile and no such section: reports in the language the user writes in, team-facing text in the
language the repo already uses. Personal language rules, if any, come from the user's rules file.

## Evidence before "green"

- Never call lint, tests or CI clean without the exit code. Filtering long output is required; losing
  the exit code is not. A `PreToolUse` guard refuses a check piped without `pipefail` and accepts
  `set -o pipefail; <check> 2>&1 | tail -n 40; echo "EXIT=$?"` and
  `<check> > <f> 2>&1; echo "EXIT=$?"; tail -n 40 <f>`.
- The verdict comes from `node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"`,
  not from reading the diff. A failing run means unfinished. "Could not verify" means unverified.
  Neither is reported as done.
- Gate exit codes: `2` is red. `3` is not verified — unregistered project, broken registry —
  never green. `127`: node is not on PATH and the gate never started — never green. 128 + the
  signal number (`129`, `130`, `143`, `149`): the gate was stopped and this run wrote nothing —
  never green, though an earlier verdict may stay in place. `0` is
  green only when the output has the line `[gate] green (…)`: `[gate] nothing ran (…)` and
  `[gate] not verified — environment unavailable:` also exit `0`.
  Where the gate does not cover the project, the verdict comes from the profile's
  `commands.verify` (or the project's own lint and tests) with their exit codes, and the
  report says the gate did not run.
- Nothing is "deployed" until the live endpoint has been hit and its answer pasted.
- A subagent's `file:line` is a claim, not a fact. Re-read the line before repeating it.

## Context hygiene

- Quote the minimal fragment; whole files stay out of main context.
- Editing a file outside the `Edit` tool prints its whole contents back into context. Point edits
  go through `Edit`; a sweep across many files is an agent's job.
- After each phase, compress: keep conclusions, drop the trail.
- After a compaction (the conversation replaced by its summary), re-read your ticket (an orchestrator:
  `${CLAUDE_PLUGIN_ROOT}/bin/epic-status` of its epic) and run `git status` before the next step. The
  summary may have dropped or bent a fact; the files have not.
- Unbounded output — logs, curl responses, DB dumps — gets filtered before it lands; delegate the
  run only when no filter does the job.
- Report to the user only what changed and what they need to decide.

## Shell commands without a confirmation

Claude Code asks a human before the shell commands below, even in `bypassPermissions`, and no allow
rule lets them through. In a session without a human (an unattended run) the request is denied and
the step breaks.

- `rm` or `rmdir` whose target could shrink to `/` or to a whole folder: a glob after `cd`
  (`rm -rf *`), or `$VAR/` followed by a glob, another `$VAR`, a `/` or nothing (`rm -rf "$M/$d"`,
  `rm -rf $T/*`), even when the folder came from `mktemp -d`. Delete by a literal path
  (`rm -rf /tmp/x/trace`) or by a variable and a fixed name (`rm -f "$L/holder.json"`). Need a clean
  folder — make a new one with `mktemp -d`; do not clean the old one. An `rm` in a loop or a
  condition is as unresolvable: name every target in one `rm`.
- A multi-line `sh -c`, `bash -c` or `zsh -c` script that may delete something and that Claude Code
  could not check (zsh built-ins such as `zmodload` count), or one fed to a shell as a here-document
  (`bash <<'EOF'`). Put a multi-line script into a file in your own scratchpad subdirectory and run
  the file (`zsh -f <file>`).
- With isolation `"worktree"`, git it cannot prove stays in the tree: one git command per call,
  literal paths, no `$(…)`, loops or `xargs` around git; read main by `git show origin/main:<path>`,
  not by `cd` to the shared checkout.

Quote a glob argument (`--include='*.ts'`): zsh stops at one that matches nothing.

In a session without a human a question is refused too: there, do not call `AskUserQuestion`.
Decide by the project's rules, recorded decisions and the brief; say so in the report. A choice only
the user can make (money, deleted data, an irreversible step, an unrecorded direction) goes into the
ticket as a question; go on with work it does not block.

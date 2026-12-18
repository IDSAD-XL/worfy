# worfy Harness — common rules

Rules for every session and every subagent. Only a Product Session and its subagents edit topic
files in `docs/product/`; the orchestrator only moves an accepted draft and records an owner
decision, the critic writes only `docs/product/critic/`.

## Plain language

Write for a competent engineer who has never seen this project. Name a thing by the term the
industry already uses — smoke test, contract test, exit code, CI job — so the sentence still
reads correctly outside this repo. When a term really is local (an epic, a wave, `legal_lock`,
`HANDOFF.md`), gloss it in half a sentence the first time it comes up in a turn. When the profile
names a glossary (`docs.context`), its terms are the project's own words.

**Codes carry their meaning.** A ticket number, ADR number, wave, finding label or any code the
project invented gets a few plain words in the same sentence the first time it appears in a
message — "backlog/18 (the lot-withdrawal button shown to a moderator)". Later mentions in the same
message may stay bare; the next message explains again, because replies are read hours or days
apart.

**Which language.** Reports to the user follow `language.reports` as `bin/profile` prints it (the
user's own setting first); the section "Language of this session" names it when known. Everything
the team sees — commits, PRs, review comments, code comments — follows `language.team`. With no
profile and no such section: reports in the language the user writes in, team-facing text in the
language the repo already uses. Personal language rules, if any, come from the user's rules file.

The rest of plain language is the rules part `writing`.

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
- Unbounded output gets filtered before it lands; delegate the run only when no filter does the job.
- Quote a glob argument (`--include='*.ts'`): zsh stops at one that matches nothing.
- Report to the user only what changed and what they need to decide.

## Unattended runs

Decide by the project's rules, recorded decisions and the brief; say so in the report. A choice only
the user can make (money, deleted data, an irreversible step, an unrecorded direction) goes into the
ticket as a question; go on with work it does not block.

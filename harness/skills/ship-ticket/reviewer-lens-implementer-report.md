# reviewer: lens "implementer's report"

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/ship-ticket/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

The question of the lens: which claims of the implementer's report do not hold. The report is the
JSON the implementer (`worfy:implementer`) returns with its change; every sentence in it is a claim
to check, not a fact. Read `not_verified` first: it names what the implementer did not check. Then:
- **Every `file:line` in `claims`.** Re-read the line and check that it shows what the claim says.
- **Every `exit_code` in `commands`.** Run the command yourself and compare your exit code with the
  reported one.
- **The strongest sentence of the report.** Look for its refutation: the test it cites passed
  before the change too, or the command it cites never ran the changed code.
- **The Evidence lines.** The lines `- evidence:` the branch adds under the items of the ticket's
  section `tickets.done_section` are claims too. In Full mode they are in the PR diff; in Silent mode
  they are in the ticket file in the Workflow folder, under the tickets root
  `"${CLAUDE_PLUGIN_ROOT}/bin/ticket" root` prints, and the diff has none.
  `"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN>` prints them under their items. For each
  line: its `ref` exists (run the command it names and compare the exit code, open the file it names),
  its `sha` is in the branch (`git merge-base --is-ancestor <sha> <branch>` exits 0), and it matches the
  item's `needs` line, if there is one. A line that does not hold is an unconfirmed claim. You write
  no Evidence lines yourself.
- **The Code story.** The story of the PR, `<tickets root>/<epic>/stories/<NN>-<slug>.md`
  (`"${CLAUDE_PLUGIN_ROOT}/bin/TICKETS.md"`, section **Code story**), is a claim too. In Full mode it
  is in the PR diff; in Silent mode it is in the Workflow folder, under the same tickets root as the
  Evidence lines, and the diff has none. Check three things: every statement of the story holds in
  the code; its fragments quote the PR's latest head
  (`"${CLAUDE_PLUGIN_ROOT}/bin/story-check" --repo <the PR's worktree> --head <head> <story>` exits
  0); and no field gives a reason in place of `not recorded` (in a story in another language, its
  word for it) that neither the ticket, the spec, the diff nor the report holds — such a reason is
  invented. A statement of the story that does not hold is a finding of the same weight as a defect
  in the code: an unconfirmed claim, with its step and the `file:line` that refutes it.
- **The `self_check` field.** Pick one entry of `self_check.mutations` and repeat it in your own copy
  (the mutation rules above): remove or invert the rule at `where`, run its `test`, and see it go red. A
  green run, a `where` that does not hold the rule, a report of `worfy:implementer` without
  `self_check`, or an empty section with no reason in `not_verified` is an unconfirmed claim.

The first line of the answer is the verdict, plain text exactly as written here: `VERIFIED`, or
`REJECTED:` and the unconfirmed claims. Your last message is the answer and nothing else: a remark
on what the last command or read showed goes into a message before your last tool call, or nowhere,
and never in front of the verdict.
Right: `REJECTED: node --test exits 1, the report says 0`.
Wrong: `**REJECTED — node --test exits 1**` (bold around the verdict, a dash in place of the colon).
Wrong: a first paragraph about what you ran, what you could not verify or what `qmd` showed, and the
verdict line at the end.
Wrong: `This confirms a clear discrepancy.` or `Confirms: the ticket's trail lists only …` on a line
above the verdict.

`VERIFIED` when every claim held, `REJECTED: <the unconfirmed claims>` when at least one did not.
If you run the project's gate, as the brief or the calling skill asks, and it exits 3 or 127 — a
broken environment, not broken code — the verdict is `REJECTED: gate 3 — <the gate's reason line>`,
as the calling skill requires, whatever the claims show. An exit 3 under a temporary HOME without
`HARNESS_HOME` (above) does not count: run the gate again by the recipe first. Every unconfirmed
claim on the list comes with its `file:line`, or with the command and both exit codes, the reported
one and yours. Nothing comes before the verdict line: no heading, no summary, no remark about `qmd`
or an ADR, not the line of a failed `profile`, which comes second under this lens. What you ran and
what you could not verify come after the verdict line, as the format above lists them. The answer's
very first characters are `VERIFIED` or `REJECTED:`: no label in front (`Verdict:`,
`VERIFIED/REJECTED:`), no bold, italics or heading mark around them, no dash in place of the colon,
no sentence about what you checked or are about to say. One verdict only: `VERIFIED` and `REJECTED`
never share the line, and the verdict is not repeated at the end of the answer. The other lines of
the answer keep the format above, and the whole answer stays within its 30 lines. What happens to
the verdict — where it is recorded, which commit it marks — is the business of the skill that
launched the review.

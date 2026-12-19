# implementer: the fields of the report

`pr` is the PR number. Fields the project does not have (`pr` with `local-green`, `worktree` with
`single`) are `null`, not omitted.
`not_verified` — only real gaps: what is not verified and why; the first line is a false premise of
the brief, if there was one (a brief line that asked you to wait for CI is one). With `pr-green-ci`
it also carries the line `ci: not awaited — the orchestrator waits for <check>` of the finish
(`implementer-finish.md`): CI is not yours to wait for, and the line says who waits. Things noticed outside the ticket do not go there — they go to
`out_of_scope` (empty — `[]`).
`sign_in_needed` — the Browser checks that did not run for want of a sign-in, one entry per role or
profile in exactly one of the two forms of `implementer-browser-checks.md`; `[]` when every
check ran or the ticket has none. The orchestrator copies each entry into the wave report.
Which tests now cover the change — separate claims in `claims`, with the path to the test.
The Code story of the PR (`story-pr.md`), when you wrote one — a claim with `item` `null`, the text
`Code story: <story path>` and the evidence `story-check <story> exit 0`; the path is the one in the branch, or in
the Workflow folder in Silent mode.
`item` — the number of the item of `tickets.done_section` the claim proves, as `ticket evidence`
prints it, the item you wrote its Evidence line under (step 6); `null` for a claim that proves no item.
`self_check` — the self-check before the PR (`implementer-self-check.md`), one entry per checked place:
`{"mutations": [{"where": "path:line", "test": "file", "red": true}], "docs": [{"claim": "...", "ok": true}],
"windows": [{"where": "path:line", "how": "..."}], "scenarios": [{"where": "path:line", "scenario": "...",
"test": "file"}], "minutes": N}`. An empty section is `[]`, and
`not_verified` says why; a surviving mutant stays with `"red": false` and its reason there too. A rule
outside every class of `risk-classes.md` that has no mutant is an entry of `mutations` too,
`{"where": "path:line", "skipped": "<class or reason>"}`: a justified skip, neither a surviving mutant nor an unconfirmed claim, and
`"red": false` still means only that the mutant survived. The verifier repeats one `"red": true`
mutant of a risk class in its own copy, so an entry it cannot reproduce is a rejected claim.
`early_review` — only in the report that ends the early review (`implementer-early-review.md`):
`"<branch> <sha>"`, the pushed head of the tests and the interface; absent in every other report.
`test_strategy` — the kind of change of the ticket skill's step 4, one of `red-first`, `refactoring`,
`view`, `dependency`, `document`, `prototype`; the early reviewer's brief takes it from here (skill
`epic-wave`, section 3).
Every claim in `claims` will be re-checked by a separate agent: a claim without evidence is
rejected, and the ticket comes back for rework.

**`removed` is not a formality but the most valuable field of the report.** Reports tend to be right
about what was added and silent about what disappeared: that is how a refusal notice on five
screens and a whole ADR rule were lost, and both times the review found it, not the report. Before
writing the report, ask yourself what, on the surfaces you touched, stopped working the way it
worked yesterday — and write it down, even if you consider the loss justified. An empty `removed` is
acceptable only when you have checked it.

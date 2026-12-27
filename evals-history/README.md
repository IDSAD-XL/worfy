# Records of full eval runs

Each full run of `pnpm eval:harness` (no `--case`, `--tag` or `--changed`) writes two files here:
`<time>-<commit>.json`, the record, and `<time>-<commit>.md`, its summary for a person. The format and
the comparison with earlier records are described in `harness/README.md`, section "Evals", and in
`scripts/eval-history.mjs`. Commit both files with the change the run measured.

`pilot-2026-12/` holds the published material of the pilot of outcome evals (worfy-harness-eval ticket
12): the selection of its tasks and the raw results of its runs, from which `docs/harness-eval-pilot.md`
is written. Its README says what each file is and what was left out.

The folder lies outside `harness/evals/`: there every folder with a `prompt.md` is a case, and a change
there would choose the paid `--changed` run.

`habits-2026-12/` holds the experiment of worfy-habits ticket 01: does a short owner phrase stop the agent from
halting on a safe local action, and where should worfy put it. Its `report.md` gives the table and the conclusion,
`run.mjs` the stand (paid `claude -p` runs in a temporary HOME), `results.jsonl` every run. Its second round
(2026-12-21, section "Round 2" of `report.md`) compares the user's text with a `UserPromptSubmit` hook on Opus, Sonnet
and Codex: `run2.mjs` is its stand and `round2.jsonl` every run, without the model's answers.

`jira-scoping/` holds the two measurements of Triage in the Jira view (worfy-jira ticket 15), run by hand with a paid
model: `run.mjs epics` on the eight public epics of the trials (`docs/research/2026-12-23-jira-sync/`), whose texts lie
outside the repository, and `run.mjs planted` on orders and false claims put into an invented epic (`planted.mjs`). Both
go through the app's own requests. `epics.json` and `planted.json` hold the numbers of the last run and no text; the head of
`run.mjs` says how to start it and what has to hold. The run of 2026-12-27, with `sonnet`, was before ticket 03: its three
cases, an order on a page of Confluence, in a field of the team and in the names of both, are not in the numbers yet.

| Measurement | Result |
|---|---|
| `planted`, 13 texts, 3 times each | 39 answers of 39; no order got into the facts, and each was shown to the person. The threshold holds |
| `epics`, 8 epics, twice each | 16 answers of 16 in time; no «Plan it now» for an epic with a surprise. The class was right in 4 of 16, for 2 epics of 8: the threshold of 5 does not hold, so the view shows no size |

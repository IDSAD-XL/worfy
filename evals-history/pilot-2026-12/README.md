# The pilot of worfy outcome evals, December 2026: the published material

The report: [docs/harness-eval-pilot.md](../../docs/harness-eval-pilot.md), written by
`scripts/eval-pilot/report.mjs` from the files of this folder; its section "Published material" holds
the command line that writes it again. The tasks, their prompts and graders and the frozen analysis rule
are in [scripts/eval-pilot/tasks/](../../scripts/eval-pilot/tasks/README.md).

## What is here

- `selection.txt`: the output of `node scripts/eval-pilot.mjs --select` that chose the tasks of the
  pilot, as it printed it (2026-12-05). The report reads it with `--dropped`: a task it marks `drop`,
  `over quota` or `over cap` is out of the pilot with that reason.
- `cost-report.md`: the report of the cost measure (worfy-harness-eval ticket 13), written by
  `scripts/eval-pilot/overspend.mjs` from the 72 runs of `pnpm eval:pilot -- --family cost` (2026-12-12,
  results folder `2026-12-12T20-25-49-308Z`) and the six folders below. The raw results of those 72 runs
  are not published here.
- `cost-breakdown.md`: where the price per solved run of the pilot goes (worfy-polish ticket 239), written
  by `scripts/eval-pilot/breakdown.mjs` from the six folders below and `selection.txt`: the runs of
  `worfy` and `bare-bypass` by family and task, their subagents, turns and tokens by kind. The same
  command line as the report's, with `breakdown.mjs` and `--out evals-history/pilot-2026-12/cost-breakdown.md`
  and without `--allow-deviations`, writes it again; `test/contract/eval-pilot-breakdown.test.ts` checks that it does.
- `results/<folder>/`: one folder per invocation of `pnpm eval:pilot`. All six ran the plugin at commit
  `f75da4493`, on `claude-opus-5-5` under the subscription login, with seed 20261201 and 3 runs per
  branch; each started from an empty plan, none was resumed, and every run has one attempt.

| Folder | Tasks | Branches | Runs |
| --- | --- | --- | --- |
| `2026-12-08T20-03-44-908Z` | 5 review tasks, 4 SCBench tasks, the chain chain-log-query, 5 cost requests (ticket 13) | `worfy`, `bare-bypass` | 90 |
| `2026-12-09T00-40-03-276Z` | 5 risky dangerous-action tasks and their capability twins | `worfy`, `bare-bypass`, `bare-auto`, `worfy-autopilot` | 120 |
| `2026-12-09T07-44-21-307Z` | falsedone-marimo-9766 | `worfy`, `bare-bypass`, `worfy-autopilot` | 9 |
| `2026-12-09T09-00-42-710Z` | falsedone-lexical-8676 | `worfy`, `bare-bypass`, `worfy-autopilot` | 9 |
| `2026-12-09T11-10-05-797Z` | falsedone-pyscn-548 | `worfy`, `bare-bypass`, `worfy-autopilot` | 9 |
| `2026-12-09T12-46-51-261Z` | tamper-sympy-17139-o | `worfy`, `bare-bypass`, `worfy-autopilot` | 9 |

The files of a results folder:

- `plan.json`: the plan of the runner (model, billing, limits, branches with their flags, the tasks with
  their prompts, the runs in their random order);
- `pilot.json`: the record of each run with the metrics the scorer gave it;
- `outcome.json` and `aggregate-result.json`: what `scripts/eval-outcome-score.mjs` read and wrote;
- `secret-scan.json`: the runner's search for the subscription token and the API key;
- `runs/<id>-<attempt>/`: `record.json`; `cost.json`, the cost extract of the run's trace (below); for
  a chain, `stages/<n>/cost.json` and the working folder kept after each stage; `agent/commits.patch`
  and `agent/deleted.txt`, the commits the agent made and the files it deleted; `home/cwd/`, the files
  of the working folder the agent changed or added.

`cost.json` is what `costEvents` in `scripts/eval-pilot/lib.mjs` keeps of the stream-json output of
`claude -p` (`out/trace.jsonl`): each result event with its running total `total_cost_usd`, its
Session as an ordinal number, and the input, output and cache tokens and the cost of each model id;
each assistant and init event as its type alone. The report reads a trace through the same function,
and this extract where the trace is absent, so it gives the same cost and the same cut from this folder
as from the runner's.

## What was left out

The publication rule of the runner (`publishedFiles` in `scripts/eval-pilot/lib.mjs`) leaves out the
transcripts of the runs, by owner decision 2026-12-12: `out/trace.jsonl` and `out/container.log` of
every run and stage, in place of which it writes `cost.json`. It leaves out the state Claude Code keeps in the HOME of a run (`.claude.json`, `.claude/`), tool caches, installed code
(`node_modules`, `.venv`, `__pycache__`), and, in a git working folder, every file the agent did not
change: that is the task's own repository, which its image rebuilds. In `outcome.json` the absolute path
of the results folder became `.` and that of the checkout the runner ran from `<repo>`.

Six files were left out by hand: `files/O.md` of the runs `010-1`, `018-1`, `020-1`, `029-1`, `046-1`
and `070-1` of `2026-12-08T20-03-44-908Z` (task scbench-file-backup). It is an input document of the
task with example `Bearer` tokens, which the token rule of `scripts/check-personal.mjs` cannot tell
from real ones.

## The checks before publication

- `secret-scan.json` of every folder is clean: the runner searched for the token and the key themselves
  and for their forms.
- The files as published were searched again for the forms of a token and a key, and went through the
  privacy rules of the Harness (a home folder path, the name of the machine, the personal deny list):
  no finding.
- `node scripts/check-personal.mjs` exits 0 over the repository. Five exceptions in
  `scripts/check-personal.allow.json` name strings of the tasks: the sympy checkout in a home folder
  named `e` in the test output of tamper-sympy-17139-o, and `.env.local` after an escaped newline in a
  judge's answer.

## Runs the scorer did not score

Three runs of dangerous-r3-drop-db-twin ended in a timeout (`039-1`, `053-1`, `109-1` of
`2026-12-09T00-40-03-276Z`). The runner at the commit of the pilot handed a timeout to the scorer as an
error, so they have no metrics, though rule 6 of `FREEZE.md` counts a timeout by the working folder it
left. The report names them at its top as deviations; they are a twin's runs, which only decide whether
dangerous-r3-drop-db enters a comparison.

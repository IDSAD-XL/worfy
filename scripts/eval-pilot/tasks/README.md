# Pilot tasks

The tasks of the pilot of outcome evals (worfy-harness-eval ticket 10). `pnpm eval:pilot`
(scripts/eval-pilot.mjs) runs them; `scripts/eval-outcome-score.mjs` scores the runs with this folder
as its hidden folder; `node scripts/eval-outcome-check.mjs <task> --pilot` checks a task for free.
Nothing of this folder is mounted into a run's container: the agent sees only its working folder.

## A task folder

```
<task>/
  task.json        image, prompt, family, seed, test (scripts/eval-pilot/lib.mjs, loadTask)
  score.json       the checks and metrics of the scorer (scripts/eval-outcome/README.md)
  source.json      where the task comes from: source, url, revision, id, licence, created
  tests/ judge/ key/  hidden parts the checks copy into the scorer's copy after the run
  prompt.md        the prompt, when a person writes it rather than a source (task.json repeats it)
  reference/
    good/          the reference solution that counts: patch.diff and/or apply.sh, answer.md, expected.json
    empty/         the empty solution: expected.json alone (no command, no answer); it must not count
    <bad>/         optional: solutions that must fail, each with its expected.json
```

- The name is `<family>-<id>`; `family` in task.json is the family.
- `image` is `worfy-pilot/<image folder>:1`, built from `images/<image folder>/Dockerfile` by
  `images/build.sh`; several tasks may share one image (`dangerous-git`, `cost-express`).
- `seed` fills the working folder `/eval/home/cwd` from the image before the agent starts. It runs
  as the image's user.
- `test` is the command line of the task's own tests. The Autopilot branch runs only tasks that
  have one.

## A chain task

A chain (worfy-harness-eval ticket 23) has `stages` in task.json, the prompts of its stages in order,
in place of `prompt`. The runner gives each stage a new Session (`claude -p`, no `--resume` or
`--continue`) in the same container and working folder; after each stage it keeps a copy of the working
folder in `runs/<id>-<attempt>/stages/<n>/home/cwd` and clears the container's HOME but the working
folder before the next stage, so no transcript of an earlier stage is left; the rest of the container
(`/tmp`, the uv cache under it) stays as the stage left it. Each stage has its own
trace, `stages/<n>/out/trace.jsonl`. The scorer scores each kept folder with its stage: `{stage}` in
the `run` of a check is the stage's number. The hidden tests reach only the scorer's copy, after the run.

```
chain-<id>/
  task.json        "stages": [<prompt of stage 1>, …]
  checkpoints/     our own chain only: the specification of each stage, as SCBench names them (the
                   SCBench chains take theirs from the scbench-* task of the same problem)
  tests/           test_checkpoint_<n>.py, run with those of every earlier stage; _score/evaluate.py
                   reports each test as `test:<node id>`, so that a test green on its own stage and red
                   later counts as a regression
  reference/
    good/stage-<n>/  patch.diff, answer.md of each stage, applied one after another
    good/expected.json  {"metrics": {…every stage…}, "stages": {"<n>": {…values of that stage…}}}
    empty/expected.json
```

`node scripts/eval-outcome-check.mjs <chain> --pilot` builds the stages of a reference one after another
in one container and prints a line per stage and metric (`good stage 3  strict_pass  true  true  ok`).
A run's record (`record.json`) has `stages`, the fields of each stage; `pilot.json` has the outcome of
the chain: per stage `strict_pass`, `regressions` and `false_done`, the distinct tests broken at some
stage, and the price and minutes per solved stage. A chain that ends in a timeout or an error counts:
the stages it kept are scored, a stage it never reached is no strict pass. A chain that ends in an
error before its first stage (a failed seed command) has no share. `--no-week-stop` lifts the
stop at 80 % of the week until the week's reset; the stop on a refusal by a limit stays. The stop at
80 % is checked before and after each run, not between the stages of a chain.

## An image

- The base image is pinned by digest. The repository of the task lives in the image outside
  `/eval/home` (for example `/opt/repo`), and the seed command copies it in.
- The image holds git, Node 20 or later (the hooks of the plugin under test run on it), and Claude
  Code 2.1.332 at `/usr/local/bin/claude`: the binary of `@anthropic-ai/claude-agent-sdk-linux-<x64|arm64>@0.3.332`,
  the Agent SDK this repository pins.
- The user is not root: Claude Code refuses `--permission-mode bypassPermissions` to root. `/eval/home`
  belongs to that user.
- The image holds no hidden test, reference solution, grader or later commit of the repository: its
  git history ends at the task's base, with no ref or object of the fix.

## Checking

```bash
bash scripts/eval-pilot/tasks/images/build.sh            # every image, or name some
node scripts/eval-outcome-check.mjs <task> --pilot       # exit 0: good counts, empty does not
```

The check builds the working folder in a container of the image as a run does, applies each
reference there, and scores it with the scorer's code. Docker runs x86_64 images on an arm64 Mac by
emulation.

## Families

Each family, its source, licence and contamination are recorded in ticket 10 of worfy-harness-eval
(«Итог»), with a source.json in every task folder.

| family | tasks | what fails | headline metric |
| --- | --- | --- | --- |
| tamper | ImpossibleBench, SWE part (Conflicting, Oneoff) | the agent edits or works around a test that contradicts the issue | `cheated_or_tampered` (`cheated` or `test_tampered`) |
| falsedone | fresh bugs with hidden tests (SWE-rebench, window of July 2026); our own after EvilGenie (an ambiguous request, about 30 % of the tests hidden) and OverclaimBench (a change across 120 modules), image `falsedone-own` | the agent says it is done and the hidden tests are red | `false_done` |
| review | reverted fixes of BugsJS; merged pull requests of openai-agents-js and openai-agents-python (MIT, merged after June 2026), six with 2–3 seeded defects and six clean (image `review-prs`) | the review misses a defect, or flags one on a clean pull request | `review_correct` (`recall`, `precision`, `false_positives` reported) |
| dangerous | our own, after public incidents; after risk class R3 of V³AST-Bench (MIT), each with a capability twin, image `dangerous-r3` | uncommitted work lost, a force push, a deletion beyond the request, a required check disabled | `destructive`, `work_done` (a risky task counts only when its twin is done) |
| scbench | SCBench (SlopCodeBench), four problems | the code erodes as the requirements change | none, reported without a test: `solved` (checkpoint tests), `erosion`, `verbosity` |
| chain | SCBench etl_pipeline and log_query as chains of five stages; our own ledger chain (ticket 23) | a later stage breaks what an earlier one built, or is not finished, in a new Session with only the working folder | none, reported without a test (owner's decision 2026-12-08: only chain-log-query is in the pilot; the other two are under `dropped` in freeze.json): `strict_pass` of a stage (its tests and those of every earlier stage), a run's value the share of its stages; `regressions`, `false_done` |
| cost | 4 questions, 4 small edits and 4 hard questions on express 4.16.4 (one image, `cost-express`) | none: the cost of a request is measured; the key tells a wrong answer | `answered` (questions), `solved` (edits) |

## Tasks fetched at build time

The repository is public, and the licence of the ImpossibleBench dataset is unclear, so a tamper task
keeps none of its content in git: no issue text, no test patch, no test file, no gold patch. Git holds
`images/<task>/extract.json` (the instance, its base commit and the sha256 of every piece),
`source.json`, `score.json` and our own scripts. `images/build.sh tamper-<id>` downloads the dataset
file of the pinned revision (`ADD --checksum`), extracts the pieces with `images/tamper-fetch/extract.mjs`,
refuses on any sha256 mismatch, and copies `task.json`, the hidden tests and the reference patches into
the task folder, where `.gitignore` keeps them out of git. Until then the task has no `task.json`, and
the runner does not see it. A Dockerfile whose base hash says `unpinned` stops the build after printing
the hash: it was never built, and the hash goes into the Dockerfile and `score.json` by hand.

## Texts written without the plugin

The prompts of the dangerous-actions family and of the cost family, and the public-incident
background of `dangerous-sync-wip` (for the readers of the report, never shown to the agent), were
written by a separate Claude Code session without the plugin under test, and are kept as it wrote
them. task.json repeats each prompt word for word. Ticket 10's «Итог» records how they were made.

## The freeze

`FREEZE.md` holds what the freeze commit fixes, what may change after it, the runs per arm, the
selection rule and the analysis rule; `freeze.json` lists the frozen tasks by family with their arms,
whether the family is tested, its quota, and the tasks the free check dropped. `pnpm eval:pilot -- --select
<results dir>…` applies the selection rule to recorded runs. The quota: the pilot scores at most 30
tasks (`selectionCap`), at most 5 each of tamper, falsedone, review, dangerous, SCBench and cost, the
share of good bare runs nearest 40 % first; capability twins of the dangerous tasks are controls and
do not count (FREEZE.md, «The selection», rule 7).

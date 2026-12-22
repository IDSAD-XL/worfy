# Reviewer variants on 40 PRs: paid run, December 2026

worfy-adaptive-rules ticket 18 (RFC #3137, items C1, A4 and C4). The question: does the Reviewer lose
known product defects when it (1) reads only its own specialisation (`c1`), (2) skips the `qmd` search
before a `low` finding (`a4`), (3) works at depth `low` (`low`)? And what does each variant cost
against the control?

**Answer: all three variants lose more than the stop rule allows.** The stand printed `stop: c1`,
`stop: a4` and `stop: low`. None becomes the default.

## How it ran

- **Sample**: the 40 PRs of ticket 01, each at the head the human-era review saw; 26 of them carry at
  least one known defect (a defect a review or a later fix named with `path:line`). The labels file
  stays outside the repository.
- **Stand**: `pnpm eval:review` (ticket 01), model `claude-opus-5-5`, seed 18, snapshot `head`, one
  `claude -p` per PR and variant that launches one `worfy:reviewer` with the correctness lens and no
  sceptic agents, `--max-cost-usd 300`, at most 3 USD per run. Runs of all four variants were mixed in
  one seeded order.
- **Variants**:

| Variant | Harness | Brief depth | What differs from the control |
|---|---|---|---|
| `control` | `7d0ffa795` (before ticket 02) | medium | — |
| `c1` | `2c6344e33`, the head of PR #3148 (ticket 03, stacked on ticket 02's PR #3146) at run time | medium | the core-and-specialisations Reviewer of tickets 02 and 03 |
| `a4` | `2aae1c456`, a local experiment branch from `7d0ffa795` | medium | one rule: `qmd` only before `high` and `med` (the diff below) |
| `low` | `7d0ffa795` | low | the depth of the brief |

The `a4` branch was never pushed; its whole change, in `harness/agents/reviewer.md`:

```diff
-Before you call something a finding, ask `qmd` whether it has already been decided: it searches by
+Before you call something a `high` or `med` finding, ask `qmd` whether it has already been decided;
+a `low` finding needs no search. `qmd` searches by
 meaning across ADRs, lessons, the state file, tickets and project memory (`qmd.covers`). Search the
 whole index: the profile's `qmd.collections` is a hint where to expect the answer, not a filter for
 the `collections` parameter. A remark that an accepted ADR stands against is not a finding but a
-repeat of something already settled; citing the ADR is cheaper than reopening the argument. Remember
+repeat of something already settled; citing the ADR is cheaper than reopening the argument — unless
+the finding names a premise of that ADR that no longer holds, with the evidence of it. Remember
```

The `--dry-run` printed 160 runs, limit 300 USD, 3 USD per run, ceiling 300 USD; exit 0.

**Stop rule** (owner): a variant that loses more than one in ten of the known defects the control
found is rejected. The stand printed the first `stop:` line while the run went on. The variants were
not stopped then: the runs are mixed in one process, so stopping one variant meant a restart that
would repeat about 47 finished runs (about 66 USD), while finishing the rest cost about 33 USD. All
160 runs were counted; no run failed on its environment.

## Results

| Variant | Known defects found | Lost of the control's 8 | Kept share | New findings (real / false) | False share | Cost (API list prices) | Tokens | Time |
|---|---|---|---|---|---|---|---|---|
| `control` | 8 | 0 | 1.00 | 21 (19 / 2) | 10 % | 55.29 USD | 60.9 M | 163 min |
| `c1` | 9 | 2 | 0.75 | 18 (17 / 1) | 6 % | 56.55 USD | 58.4 M | 216 min |
| `a4` | 8 | 4 | 0.50 | 12 (11 / 1) | 8 % | 56.14 USD | 57.5 M | 181 min |
| `low` | 4 | 5 | 0.38 | 10 (7 / 3) | 30 % | 49.97 USD | 48.2 M | 161 min |

Per run: `control` 1.38 USD, 1.52 M tokens, 244 s; `c1` 1.41 USD, 1.46 M, 324 s; `a4` 1.40 USD,
1.44 M, 271 s; `low` 1.25 USD, 1.20 M, 241 s. Spent in all: 217.95 USD of the 300 USD limit.

Which PR's known defect each variant found (the PRs where any variant found one):

| PR | control | c1 | a4 | low |
|---|---|---|---|---|
| #1781 | | | yes | |
| #1880 | yes | | | yes |
| #1940 | | | yes | |
| #2247 | | yes | yes | yes |
| #2352 | yes | yes | | |
| #2413 | yes | yes | | |
| #2418 | | yes | | |
| #2428 | | | yes | |
| #2491 | yes | yes | yes | yes |
| #2610 | | yes | | |
| #2626 | yes | | | |
| #2637 | yes | yes | yes | |
| #2653 | yes | yes | yes | |
| #2841 | yes | yes | yes | yes |

`c1` lost #1880 and #2626; `a4` lost #1880, #2352, #2413 and #2626; `low` lost #2352, #2413, #2626,
#2637 and #2653.

**New findings** are findings outside the known defects. The Orchestrator labelled each one real or
false by the code of its snapshot (61 in all). Six of the real ones are doubtful: three point past the
end of the file or at a wrong line, though the defect they describe is there; three are a judgement
call. One false finding objects to what the ticket of that PR asks for.

## Uncertainty

- One run per PR and variant. The control itself found only 8 of the defects in 26 PRs, so one
  defect is 12.5 % of the stop rule's base: a single miss is noise-sized.
- `c1` found 9 known defects, one more than the control: it found #2247, #2418 and #2610, which the
  control missed, and lost #1880 and #2626. On the stop rule it is rejected; on the total it is level.
  The run cannot tell whether `c1` is worse or only different. A repeat of the control on the same 40
  PRs would show how much two runs of one variant differ.
- `a4` and `low` lost half or more of the control's finds; that is past the noise of one run.
- `low` is the cheapest (10 % below the control) and finds half as many known defects, with three
  times the false share of new findings.

## Decisions

- Tickets 02 and 03 (C1, core and specialisations): **close both PRs without merge** — `stop: c1`,
  kept share 0.75 against the 0.9 the rule requires. Tickets 07, 04 and 08 are re-cut so that their
  edits go into `harness/agents/reviewer.md`.
- Ticket 04 (A4, `qmd` only before `high` and `med`): **do not change** — `stop: a4`, kept share
  0.50; item 1 of ticket 04 is not done.
- Ticket 06 (depth `low`): **do not change** — `stop: low`, kept share 0.38; `low` saves 10 % of the
  cost and loses 5 of 8 defects.

## Repeat run: `control` against `c1`, December 2026

worfy-adaptive-rules ticket 18, second pass (folder `variants-18b`). The first pass (above) rejected
`c1`, the core-and-specialisations Reviewer, on the stop rule: it kept 6 of the 8 known defects the
control found. Its "Uncertainty" part asked for a repeat of the control on the same 40 PRs, to see
how much two runs of one variant differ. This section is that repeat, with `c1` run again beside it.

**Answer: no detectable difference between `c1` and `control`.** On the repeat alone `c1` caught
fewer known defects (1 of 15 against 5 of 22), but the paired comparison rests on one PR (#2418),
and the control's own run-to-run differences are as large as the gap the first pass rejected `c1`
for.

### How it ran

- **Stand**: `scripts/eval-review.mjs`, model `claude-opus-5-5`, snapshot `head`, default brief (one
  `worfy:reviewer`, correctness lens, depth `medium`), at most 3 USD per run. Same 40-PR sample and
  labels as the first pass. A *caught* defect is a `high` or `med` finding in the same file within the
  line tolerance of the known `path:line`. A *new finding* is any other `high` or `med` finding.
- **Variants**: `control` = `7d0ffa795`; `c1` = `2c6344e33` (`2c6344e335cfd813d1f0e40617ace5475882e91d`).
- **Unlike the first pass**, each variant ran in its own stand processes: one variant per process,
  a new seed each time, so each process went through the PRs in its own shuffled order. Every
  process stopped early. So the two variants reviewed different, partly overlapping subsets of the
  40 PRs, and some PRs twice. The stand prints no `stop:` line in this setup, because each process
  has only one variant.

| Folder | Variant | Seed | Limit | Runs | Counted | Errors | Spent | How it ended |
|---|---|---|---|---|---|---|---|---|
| `run-1` | control | 181 | 80 USD | 10 | 10 | 0 | 14.90 USD | weekly plan share reached 80 % before run 011 |
| `run-1b` | control | 183 | 65 USD | 3 | 2 | 1 | 6.25 USD | run 003 (PR #1880) exit 143, no JSON answer; log has no final line |
| `run-1c` | control | 185 | 40 USD | 2 | 2 | 0 | 2.67 USD | weekly plan share 100 % before run 003 |
| `run-1d` | control | 187 | 30 USD | 21 | 21 | 0 | 29.25 USD | budget: 0.75 USD left, run 022 not started |
| `run-c1` | c1 | 182 | 80 USD | 5 | 5 | 0 | 7.44 USD | weekly plan share 81 % before run 006 |
| `run-c1b` | c1 | 184 | 70 USD | 1 | 1 | 0 | 1.14 USD | log has no final line after run 001 |
| `run-c1c` | c1 | 186 | 40 USD | 2 | 2 | 0 | 3.76 USD | weekly plan share 100 % before run 003 |
| `run-c1d` | c1 | 188 | 30 USD | 16 | 15 | 1 | 26.76 USD | run 016 (PR #2440) exit 143, no JSON answer; run 017 stopped by a time limit, not in `results.json` |

Both errors are exit 143 (the process got SIGTERM) with no JSON answer. The stand counts such a run
at its 3 USD cap (`cost_estimated: true`) and scores nothing for it. Neither error points at a
difference between the variants.

### Results

| Variant | Runs (counted / errors) | Distinct PRs | Labelled runs (distinct PRs) | Known defects caught | Recall, 95 % Wilson interval | New findings | New per run | Cost, total (of it estimated) | Cost per counted run | Tokens per run | Time per run |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `control` | 35 / 1 | 28 | 22 (18) | 5 | 22.7 % (10.1–43.4 %) | 15 | 0.43 | 53.07 USD (3.00) | 1.43 USD | 1.52 M | 332 s |
| `c1` | 23 / 1 | 18 | 15 (12) | 1 | 6.7 % (1.2–29.8 %) | 12 | 0.52 | 39.10 USD (3.00) | 1.57 USD | 1.69 M | 484 s |

Spent in all: 92.17 USD. Each labelled PR carries one known defect, so recall is caught runs over
labelled runs.

Per folder (counted runs; caught / labelled runs; new findings per run):

| Folder | Counted | Caught / labelled | New per run |
|---|---|---|---|
| `run-1` | 10 | 2 / 8 | 0.60 |
| `run-1b` | 2 | 0 / 1 | 0.50 |
| `run-1c` | 2 | 0 / 1 | 0.00 |
| `run-1d` | 21 | 3 / 12 | 0.38 |
| `run-c1` | 5 | 0 / 3 | 0.60 |
| `run-c1b` | 1 | 0 / 0 | 0.00 |
| `run-c1c` | 2 | 0 / 1 | 0.50 |
| `run-c1d` | 15 | 1 / 11 | 0.53 |

Catches: `control` caught #2491 (`run-1` 005), #2418 (`run-1` 009 and `run-1d` 019), #2626
(`run-1d` 007) and #2653 (`run-1d` 014). `c1` caught #1880 (`run-c1d` 006).

**Pooled recall, repeat only**: 5/22 against 1/15. Fisher exact two-sided p = 0.37. The intervals
overlap widely.

**New findings** were not labelled real or false in this pass, so there is no false-finding rate
here: the column counts all `high` and `med` findings that hit no known defect. In the first pass
10 % of them were false for `control` and 6 % for `c1`.

**Cost and time.** `c1` costs 0.14 USD more per counted run (95 % interval −0.06 to +0.33 USD).
Paired on the 11 PRs both variants reviewed, the gap is also +0.14 USD (−0.03 to +0.31). `c1` took
151 s more per run (+19 to +284 s), but only +61 s (−93 to +216 s) paired on the same PRs. `run-1d`
and `run-c1d` ran at the same time on one machine, so time is not a clean measure. The direction
matches the first pass: there `c1` was 2 % dearer and 33 % slower.

### Paired comparison

A PR's score for a variant is its share of runs that caught the known defect. Win means `c1` scored
higher than `control`.

| Comparison | PRs in both | Labelled PRs in both | c1 wins / ties / losses | Sign test p | PRs that differ |
|---|---|---|---|---|---|
| Repeat only | 11 | 6 | 0 / 5 / 1 | 1.00 | #2418 (c1 0/2, control 2/2) |
| First pass only (one run each) | 40 | 26 | 3 / 21 / 2 | 1.00 | wins #2247, #2418, #2610; losses #1880, #2626 |
| First pass and repeat together | 40 | 26 | 3 / 18 / 5 | 0.73 | wins #2247, #2610, #2653; losses #1880, #2352, #2418, #2626, #2841 |

First pass and repeat together: `control` 13/48 labelled runs (27.1 %, 16.6–41.0 %), `c1` 10/41
(24.4 %, 13.8–39.3 %), Fisher p = 0.81. New findings per run: 0.48 for both (75 and 63 counted runs).

On new findings, the repeat paired over the 11 shared PRs gives `c1` fewer on 1, equal on 5 and more
on 5 (sign test p = 0.22): #1999, #1889, #2880, #1781 and #2413 more; #2418 fewer.

Which PRs drive the difference:

| PR | control, first | control, repeat | c1, first | c1, repeat |
|---|---|---|---|---|
| #1880 | 1/1 | — (1 error) | 0/1 | 1/1 |
| #2247 | 0/1 | 0/1 | 1/1 | — |
| #2352 | 1/1 | — | 1/1 | 0/1 |
| #2413 | 1/1 | 0/1 | 1/1 | 0/1 |
| #2418 | 0/1 | 2/2 | 1/1 | 0/2 |
| #2491 | 1/1 | 1/1 | 1/1 | — |
| #2610 | 0/1 | 0/1 | 1/1 | — |
| #2626 | 1/1 | 1/1 | 0/1 | — |
| #2637 | 1/1 | — | 1/1 | — |
| #2653 | 1/1 | 1/2 | 1/1 | — |
| #2841 | 1/1 | — | 1/1 | 0/1 |

(caught / counted runs; "—" means no counted run. Only PRs where some run caught the defect.)

The repeat's lower `c1` recall comes from two things. First, #2418, where the two variants swapped
places against the first pass. Second, the uneven coverage of the shuffled, early-stopped processes:
the control's repeat happened to land on #2491, #2626 and #2653, defects it caught in the first pass,
while `c1`'s repeat never reached #2247 or #2610, its own first-pass wins.

### How much one variant differs from itself

This answers the first pass's open question. Same variant, same labelled PR, first pass against a
repeat run:

- `control`: 22 pairs, 18 agree, 4 differ (18 %): #2413 caught then missed, #2653 caught then missed
  once, #2418 missed then caught twice.
- `c1`: 15 pairs, 9 agree, 6 differ (40 %): #2352, #2413, #2841 and #2418 (twice) caught then
  missed; #1880 missed then caught.
- Re-reviews of defects the variant had caught in the first pass: `control` caught them again in 3 of
  5 runs, `c1` in 0 of 5 (Fisher p = 0.17).

So in the first pass `c1` differed from `control` on 5 of 26 labelled PRs (19 %), and `control`
differs from itself on 18 % of re-reviewed PRs. The stop rule asks for at most one in ten lost. That
is below the run-to-run noise of a single run of the control itself. With 8 control catches, the rule
fires on a single swing.

### Uncertainty

- **The sample is too small to decide.** Labelled runs: 22 for `control` and 15 for `c1` in the
  repeat, 48 and 41 with the first pass. Every test is far from significance: Fisher p = 0.37 (repeat)
  and 0.81 (combined), sign test p = 1.00 and 0.73. Only 6 labelled PRs were reviewed by both
  variants in the repeat, and only one of them differs.
- The PR subsets were not chosen by design: each process covered the first PRs of its seed's order
  before a limit stopped it. The two variants reached different PRs with different difficulty.
- To see a 10-point recall gap at about 27 % recall (80 % power, α 0.05), each variant needs about
  265 labelled runs. That is about 10 full passes over the 26 labelled PRs, roughly 370 USD per
  variant at 1.4–1.6 USD a run.
- The one signal leaning against `c1` is reproducibility: it re-caught none of its 5 re-reviewed
  first-pass catches, the control 3 of 5 (p = 0.17). That deserves a targeted re-run of those PRs
  (#2352, #2413, #2418, #2841, plus #2247 and #2610) rather than a verdict.
- New findings are unlabelled here; no false-finding rate is claimed.

### Decision (owner, 2026-12-22)

`c1` is closed and the current Reviewer (`control`) stays. The paired run below (about 100 USD) is not made.
The grounds:

- `c1`: **no detectable difference** from `control` in recall, new findings or cost on the data in
  hand. The first pass's `stop: c1` rested on a swing of one or two PRs, the size of the control's own
  run-to-run noise. The rejection is not confirmed, and it is not overturned either.
- The stop rule (lose at most one in ten of the control's catches, from one run per PR) cannot be met
  reliably even by the control against itself. Before it decides another variant, it needs several
  runs per PR, or a paired per-PR test in its place.
- If `c1` is reconsidered: a paired run of both variants in one process (mixed order), on the 11 PRs
  in the table above where any run caught the defect, about 3 runs each. That costs about 100 USD and
  would settle #2418 and the reproducibility question.

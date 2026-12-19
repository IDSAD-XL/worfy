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

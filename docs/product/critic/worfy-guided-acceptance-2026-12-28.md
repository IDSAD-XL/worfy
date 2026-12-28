# Critic: worfy-guided-acceptance — 2026-12-28

Plan: `.scratch/worfy-guided-acceptance/spec.md`
Verdict: Split — the trial and the text part (01–04, plus the recipes for open decisions, now in 09) can stand as one small Epic; the preparation service, web pages and foreign desktop apps (05, 06, 08) serve almost none of the counted items and should wait for evidence from another Project.

## Objections

### 1. Tickets 05, 06 and 08 build three kinds of place for which the spec's own count finds one item in 324, and none in the open acceptances

Fact: `.scratch/worfy-guided-acceptance/spec.md:32` counts web pages as 1 of 324 items and 0 of the 81 items in the acceptances of 23 Epics; its one example is a CI run on GitHub. The table at `:27-37` has no row for a terminal command or for a foreign desktop app. Ticket 05 (`:240`) builds the worktree, `setup`, `start`, `ready` and `terminal`; 06 (`:241`) builds `page`; 08 (`:243`) builds the foreign desktop app and the panel over its window. The final acceptance, Ticket 10 (`:245`), waits for 08 and 09, and 09 waits for 06 and 07 (`:244`). `:47` says of other Projects "Эта выборка о них ничего не говорит", and `:274-276` lists as unchecked both a Browser page without a Node on the Canvas and a panel over a full-screen app.

Judgement: The hardest and least checked half of the Epic rests on a guess about other Projects, while the counted need is decisions and worfy's own screens. It also holds up the finish: the Epic cannot be accepted before a floating panel over somebody else's app works. Cut here: move 06, 08 and the `start`/`ready`/`terminal` part of 05 to a second Epic, opened once ten or so real manual items from a website or CLI Project have been sorted the same way.

Owner decision:

### 2. The benefit claimed after 03 and 04 does not arrive until 09, because existing items have no recipe before that

Fact: `.scratch/worfy-guided-acceptance/spec.md:247` says "после 03 и 04 уже закрываются решения и картинки (22 из 81 пункта приёмок), после 07 — ещё 12". `:105` says "У старых пунктов recipe-ов нет", and `:138` says an item without a recipe stays in today's view. The recipes for open acceptances and "Prepare older checks" are Ticket 09, which comes after 04, 06 and 07 (`:244`). Before that, the only recipes planned for existing items are the ten of the trial (`:236`).

Judgement: After 03 and 04 the new screen opens with at most the trial's items, so the 22 decisions stay where they are until the page and check copy work is finished. The first useful result comes at the end of the Epic, not in the middle. Writing recipes for the open decisions needs only the format from 02 and the screen from 03, so that part of 09 should be its own Ticket right after 03 and 04, with no link to 06 or 07.

Owner decision:

### 3. For worfy's own screens with made-up data, the project already has a cheaper path that the owner chose: the Delegated check, proved by the e2e tests

Fact: Commits `37134de36` (#2862) and `3fd4be581` (#2895) record the owner's decision of 2026-12-09 (Q4, «оставь только то, что требует меня»): acceptance items proven by tests or CI get their evidence from the Orchestrator, and their `needs:` line changes from `mac stable` to `mac`. By `grep` on this tree, 157 of the 263 `owner-check pass` lines in `.scratch/*/issues/` name such a delegation. The spec's own example of this kind, `worfy-results` 12 (`spec.md:30`), asks to open a prototype from Results and from Library, switch the theme and press Esc (`.scratch/worfy-results/issues/12-просмотр-прототипа-внутри-worfy.md:103-104`); `test/e2e/results-prototype-viewer.spec.ts:160` and `:229` test those steps. The spec mentions the Delegated check only to say it goes its previous way (`spec.md:180`).

Judgement: Ticket 07 would start a second copy of worfy on the fake agent so that the owner repeats by hand what a test on the same kind of data already does. The argument that only the same Stable copy counts (`spec.md:48-49`) is weaker than it looks, since the owner has already accepted `needs: mac` for such items. Run the 48 items of this kind (12 in the acceptances) through the 2026-12-09 rule before building 07, and build it only if enough items are left that need the owner's own opinion.

Owner decision:

## Alternative

A first Epic of five steps:

1. A docs pass applies the owner's 2026-12-09 rule to the 48 items that need only a worfy screen with made-up data, and counts what is left.
2. The trial of Ticket 01, on decisions, pictures and the items left from step 1. It also times today's way on a few similar items: `spec.md:55` says nobody has measured it, and the stop rule at `:236` counts only working recipes.
3. The recipe format and `check-recipe`, for `text` and `pictures` only (02).
4. The Sitting screen and sending answers as a list (03, 04).
5. Recipes for the decisions in the open acceptances (part of 09), then the owner's acceptance.

The check copy (07) follows only if step 1 leaves enough items for it. Pages, terminal and foreign apps (05, 06, 08) become a second Epic after a sample from another Project. The spec as written is better on one point: it settles one recipe format for every kind of place at once, so a later Epic would not have to extend it.

## What the critic cannot know

- How many of the 48 screen items really have a test that covers them. Only the spec's example `worfy-results` 12 was compared with its test; its other example, `worfy-polish` 221, asks for a look at hover styles and may well need the owner's eye.
- Whether the sorting of the 324 items is right. The per-kind counts were taken from the spec and not recounted; the spec itself allows an error of a few items per kind.
- How manual items look in other Projects. No such data is in this repository, and it is the main argument for `page`, `terminal` and `app`.
- How long the owner spends on preparing a check today, and how often the Acceptance view is used: there is no product analytics.
- The prototype Card was not opened. The start of a second Stable copy beside a running one was not tried: this review only reads. No web sources were needed.

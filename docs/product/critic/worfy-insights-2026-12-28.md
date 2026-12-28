# Critic: worfy-insights — 2026-12-28

Plan: `.scratch/worfy-insights/spec.md`
Verdict: Reorder — the tickets are mostly right, but the server path (09) is blocked behind the ticket it must replace while Anthropic has not answered, and the first test of the model's answers comes after everything that relies on them.

## Objections

### 1. Ticket 09 cannot go before Ticket 06 for friends, as the spec promises, because the table blocks it by 06 and 08

Fact: Open question 2 recommends that, with no answer from Anthropic by Wave 5, "Ticket 06 работает только у владельца, а для друзей Ticket 09 идёт раньше" (`.scratch/worfy-insights/spec.md:281-282`), and the risk table says that a "no" makes the server switch everyone to `server` "без новой сборки" (`spec.md:273`); the Waves table puts 06 in Wave 5 and 09 in Wave 7 with `Blocked by` 06, 08 (`spec.md:258`, `spec.md:261`), and the client part that adds the `context` lines to a Report is described only in 09 (`spec.md:220`).

Judgement: The switch does nothing until 09 has shipped, so in the likely case of no answer by Wave 5 friends get no Diagnosis at all until Wave 7, after the digest. Nothing in 09 needs the digest; from 06 it needs only the quote check, which can be a small shared module written by whichever ticket goes first. Block 09 by 07 (both edit `insights-server/`), drop 08 and 06 from its line, and move 08 after it; 06 stays in the first version and keeps its place.

Owner decision:

### 2. Whether Haiku finds causes is first measured in Wave 8, after both diagnosis paths are built, and that measurement waits for an optional ticket

Fact: The spec says it does not know "Умеет ли Haiku находить причину ошибок worfy" (`spec.md:17`) and that no model call was made (`spec.md:287`); the check of the first 15 groups is Ticket 10, Wave 8, `Blocked by` 09 (`spec.md:262`), 09 needs an API key that is still open question 3 (`spec.md:283`), and fewer than 5 right of 15 turns local diagnosis off (`spec.md:232-233`); its own research advises that the owner first runs the same model on the same packets at home (`docs/research/2026-12-28-user-analytics/README.md:351-352`); the read-only one-shot call with `readFolders`, `maxReads` and `outputSchema` already exists (`src/main/vendors/one-shot.ts:7-46`), and closed tickets hold bugs with a proven cause, for example `worfy-polish/112` with its stderr line and stack and `worfy-polish/117` with file and line.

Judgement: The model can stay in the first version and still be tried first: a script that gives Haiku and Sonnet ten or so fixed bugs, the source as it was before each fix and the log lines that remain costs a small ticket and, at the spec's own prices, a few dollars at most. It would show before the large Ticket 06 whether Haiku is the right first model and what the packet lacks, for example whether 200 log lines are enough. Past bugs are easier to choose than real groups, so the 15-group check stays, but it should be blocked by whichever diagnosis path ships first, not by 09.

Owner decision:

### 3. "Fixed: … You hit this 3 times" is placed in What's new, which is not available after an Update

Fact: The spec shows the line to the friend "после Update" in What's new, when the running build is not older than `Fixed in` (`spec.md:53`, `spec.md:192-193`), and gives Ticket 07 only `insights-server/` and `src/main/update/whats-new.ts` (`spec.md:259`); What's new lists the PRs between the running copy and a newer version that waits (`docs/features/updates.md:320-322`), throws "there is no Available update to compare with" without one (`src/main/ipc/update.ts:197-201`), and closes in the window when there is no Update to show (`src/renderer/shell/footer/VersionChip.tsx:86-87`).

Judgement: Right after the Update that brings the fix there is normally no What's new to open, so the only thing a friend gets from this epic would not appear; it would show up at the next waiting Update, in a list about another version. The place that does exist after a restart is the toast that Ticket 05 already uses as its model. This makes the friend's line a separate change in the window from the GitHub issues made on the server: cut Ticket 07 in two and give the client half the toast and its files in `src/renderer/update/`.

Owner decision:

## Alternative

The same scope, with the model on the user's machine still in the first version:

1. Wave 1: 01, and beside it a new small ticket: Haiku and Sonnet on about ten fixed bugs with known causes, result written into the spec. The question to Anthropic goes out the same day.
2. Waves 2–4: 02; 03 and 04; 05, then the stop on the owner's own Reports. The repository has no GitHub Release today (`gh api` returns 0; ADR-0089 leaves Releases to stage E4), so 05 also says who creates the one that carries `insights.json`, or names another place for the address.
3. Wave 5: 06 and the server half of 07 (issues in the private repository). Without an answer from Anthropic, 06 is on only for the owner.
4. Wave 6: 09, blocked by 07 only, and the client half of 07 (the "Fixed" toast). If the answer is "no", 09 goes before 06.
5. Wave 7: 08. Wave 8: 10, blocked by the first diagnosis path that shipped and by 08.

## What the critic cannot know

- How many installations are active, how often they fail and how many different errors they would send: there is no product analytics, and this epic is what would start it. So whether 15 real groups gather within 6 weeks is a guess.
- What Anthropic will answer about a background call on a user's subscription. Its pages and the Cloudflare limits were not opened again; the spec's quotes were taken as they are, and no objection rests on them.
- How good Haiku is on worfy's errors: no model was called for this review.
- Whether function names survive in the built code and how many of the console lines carry user text: the spec lists both as unchecked. A search finds 659 calls in `src/main`, about 570 of them with a label on the same line; their texts were not read.
- Whether the number for the first ADR stays free: `docs/adr/0129-one-assistant-for-a-pair-of-machines.md` is already on `origin/main`, so the numbers 0129 and 0130 in the spec need to move.

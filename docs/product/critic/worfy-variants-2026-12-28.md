# Critic: worfy-variants — 2026-12-28

Plan: `.scratch/worfy-variants/spec.md`
Verdict: Split — cut the epic at its own stop: Quick prototype (Tickets 01–06 and its half of 10) is one epic with a first stop right after Ticket 01; variants in the Project's code (07–09) wait for a Project that needs them and for a cheaper design to be compared.

## Objections

### 1. The stop comes after five app tickets, and its rule for going on is already met by choices the repository has on record

Fact: The spec says whether variants change the choice is checked by "Ticket 01 и остановка после Ticket-а 06" (`.scratch/worfy-variants/spec.md:30-31`), but only the stop after 05 and 06 has a rule: close when four of five sets are taken whole as the model's own default, go on when "хотя бы в двух из пяти выбран другой вариант или Mix" (`spec.md:260`, `spec.md:268-269`); the spec counts three earlier choices (`spec.md:17-22`) and leaves out a recorded mix of three prototype variants, base C with the check sheet of B and the click of A (`docs/product/prompt-privacy/issues/08-прототип-вставки.md:29-32`), and says that taking a part of C for Code story "было нечем" (`spec.md:19-20`), while that ticket's answer is variant B plus one small diagram kept from C (`docs/product/code-stories/issues/12-как-выглядит-вид-story.md:44-46`).

Judgement: Two mixes are already on record, both agreed in words over one HTML file with a variant switcher, so the rule for going on can hardly fail and does not test what Tickets 02–05 add: three live frames side by side, picking with the mouse, and D next to its sources. Put a stop with its own rule after Ticket 01 and ask there whether the person needed more than words and Focus mode; otherwise five tickets of app code are spent before the first decision. The stop also needs the model's own default written down before the person chooses, and no ticket after 01 records it.

Owner decision:

### 2. The second level builds three worktrees, three servers and a port and sign-in exception, while the existing prototype skill gets three variants from one server

Fact: `harness/skills/prototype/UI.md:20` renders the variants "on the same route, gated by a `?variant=` URL search param" and keeps the existing data fetching, params and auth; the spec names that skill as the base and says only that its variants stand "по очереди, а не рядом" (`spec.md:204`), then plans three worktrees with a dev server each, free ports, process-tree shutdown, branch cleanup and an ADR for temporary origins (`spec.md:72`, `spec.md:174-195`, `spec.md:261-262`); the same dev-server-per-worktree mechanism was put off earlier with the reason "Нужен Project с web UI, где несколько Ticket-ов идут сразу: у самого worfy один dev server — приложение Electron" (`docs/research/2026-11-13-competitors/README.md:862`), which the spec does not mention, while its trial uses "Три настоящих экрана worfy" (`spec.md:254`).

Judgement: Three Browser Nodes on one server, at `?variant=a`, `b` and `c`, stand side by side with one port, one sign-in and one origin that can be listed in the Browser profile, so most of Ticket 07, much of 08 and question 4 to the owner fall away; the price is that the variants share one tree and must not edit the same shared component. Sets made on worfy's own screens cannot show that the second level is needed, because the reason for the earlier delay still holds for worfy itself. Move 07–09 out of this epic, and start them when a Project with a web UI asks for variants on a real screen, with the one-server form compared first.

Owner decision:

### 3. The feature page and Linked machine support of the first level wait for the second level, and a saved set does not open whole on a Linked machine

Fact: Ticket 10, "Linked machine и страница `docs/features/variants.md`", comes after 05 and 09 (`spec.md:264`), though the epic may close at the stop before 07 (`spec.md:268-269`); the three pages take their data from a separate `data.js` through `<script src>` (`spec.md:130`), Ticket 05 copies the set into the epic's folder (`spec.md:258`), and the viewer of that folder says "on a Linked machine only the `.html` itself is served, not the files beside it" (`src/main/results/prototype-viewer.ts:27-28`).

Judgement: If the owner stops the epic where the spec allows it, the shipped first level has no feature page and no checked behaviour on a Linked machine. There the variants saved as the reason for the decision would open without their data. Split Ticket 10: the page and the Quick part go after 05 and before the stop, and Ticket 05 either writes the data into each saved `.html` or names the Linked machine limit.

Owner decision:

## Alternative

Epic one, Quick prototype only:

1. Ticket 01 as written, plus a table of the variant prototypes already in `docs/product/` (what was taken, whole or in parts) and the model's own default noted before each choice.
2. Stop: did the person miss anything that words and Focus mode Columns did not give? If not, the skill `variants` is the result and the epic closes.
3. If yes: 02, then 03, 04 and 05 in order, 06 beside 03, then the Quick half of 10, with the feature page.

Epic two, variants in the Project's code, is written later: one dev server with `?variant=` and three Browser Nodes first; a worktree per variant only if a real case shows that one tree is not enough. The dev server module then belongs to the preview epic (direction 4), which needs it for parallel tickets anyway.

## What the critic cannot know

- How often people ask for a new screen, and who besides the owner would use this: there is no product analytics.
- Whether the owner would have chosen differently with the variants side by side: the earlier choices are recorded as words. In the prompt masking case the owner answered "все да" to a proposed mix, and the ticket notes that the prototype's interface had not been checked in a browser.
- The prototype Card the spec names was not opened, and neither were the outside pages in its comparison table; no objection rests on them.
- Three frames of one Card at once, the frame `color-scheme` in Electron and the memory of three dev servers were not run; the spec lists them as not checked too.
- Whether one server with `?variant=` suits a given Project: that depends on its router and shared styles, and no such Project was tried.

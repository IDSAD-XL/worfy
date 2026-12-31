---
name: to-tickets
description: Use to break a plan, a spec or the current conversation into tracer-bullet tickets. Publishes them to the configured tracker, each with its blocking edges.
disable-model-invocation: true
---

# To Tickets

Break a plan, spec, or conversation into a set of **tickets**: tracer-bullet vertical slices, each declaring the tickets that **block** it.

The issue tracker is the ticket folder of the worfy project profile: `"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.root`; its format and operations are in `${CLAUDE_PLUGIN_ROOT}/bin/TICKETS.md`, section "Wayfinding operations". If the project has no profile, suggest `/worfy:connect-project`.

## Process

### 1. Gather context

Work from whatever is already in the conversation context. If the user passes a reference (a spec path, an issue number or URL) as an argument, fetch it and read its full body and comments.

### 2. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Ticket titles and descriptions should use the project's domain glossary vocabulary, and respect ADRs in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 3. Draft vertical slices

Break the work into **tracer bullet** tickets.

<vertical-slice-rules>

- Each slice cuts a narrow but COMPLETE path through every layer (schema, API, UI, tests): vertical, NOT a horizontal slice of one layer
- A completed slice is demoable or verifiable on its own
- Each slice is sized to fit in a single fresh context window
- Any prefactoring should be done first

</vertical-slice-rules>

Give each ticket its **blocking edges**: the other tickets that must complete before it can start. A ticket with no blockers can start immediately.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change (rename a column, retype a shared symbol) whose **blast radius** fans across the whole codebase, so a single edit breaks thousands of call sites at once and no vertical slice can land green. Don't force it into a tracer bullet; sequence it as **expand–contract**. First expand: add the new form beside the old so nothing breaks. Then migrate the call sites over in batches sized by blast radius (per package, per directory), each batch its own ticket blocked by the expand, keeping CI green batch to batch because the old form still exists. Finally contract: delete the old form once no caller remains, in a ticket blocked by every migrate batch. When even the batches can't stay green alone, keep the sequence but let them share an integration branch that all block a final integrate-and-verify ticket; green is promised only there.

### 4. Quiz the user

Present the proposed breakdown as a numbered list. For each ticket, show:

- **Title**: short descriptive name
- **Blocked by**: which other tickets (if any) must complete first
- **What it delivers**: the end-to-end behaviour this ticket makes work

Ask the user:

- Does the granularity feel right? (too coarse / too fine)
- Are the blocking edges correct: does each ticket only depend on tickets that genuinely gate it?
- Should any tickets be merged or split further?

Iterate until the user approves the breakdown.

### 5. Publish the tickets to the configured tracker

Publish the approved tickets. **How** depends on the tracker `/worfy:connect-project` configured; the tickets are the same either way, only the shape of the blocking edges changes:

- **Local files** → write one file per ticket under `<tickets root>/<epic>/issues/<NN>-<slug>.md` (`"${CLAUDE_PLUGIN_ROOT}/bin/ticket" root` prints the absolute tickets root; in Silent mode the Workflow folder), numbered from `01` in dependency order (blockers first). Each file's `Blocked by:` line lists the numbers of the tickets it depends on (`Blocked by: 01, 03`), or says `None — can start immediately`. Use the per-ticket file template below: one ticket per file, never a single combined file; its `## Done when` heading is the heading `tickets.done_section` of the profile (`"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.done_section`). Then fill the `## Waves` table of the spec, `<tickets root>/<epic>/spec.md`, from the tickets' `Blocked by:` lines: one row `| <wave> | <tickets> | <why> |` per wave, counted from 1, ticket numbers joined by a comma and a space (`05, 06`); a ticket's wave comes after the waves of all its blockers, and tickets of one wave do not block each other. `/worfy:epic-wave` runs row N on "run wave N of epic X".
- **A real issue tracker (GitHub, Linear, …)** → publish one issue per ticket in dependency order (blockers first) so each ticket's blocking edges can reference real identifiers. Use the platform's native blocking relationship where it has one; otherwise set each ticket's "Blocked by" to the blocking issues. If the source was an existing issue, make each ticket its sub-issue (tracker doc's operation). The tickets carry no label; they are agent-grabbable by construction.

**A manual item is written for the owner.** One step per item:
`Do: <what the owner does> → Expect: <what the owner should see>`, the two labels in the language of
the project's documents. Under it goes a `needs: <platform> [<copy>]` line that names where the owner
checks it. A longer check is several such items, one per step, never one item with a list of steps.
What the orchestrator prepares before the owner's steps (a sandbox, a fixture, an update of the stable
copy) is not a manual item: it goes into the same ticket as items without the manual mark, before the
step it serves. A step that can be seen without a live model, an account or a second machine gets a
Check recipe with the implementation, from which worfy opens the place for the owner: keep such a step
in an item of its own, apart from a step that needs one of these. A manual item is one the owner
checks by hand; its mark is `tickets.manual_mark` of the profile
(`"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.manual_mark`), in parentheses after the
checkbox. The format of `needs:` is in `${CLAUDE_PLUGIN_ROOT}/bin/TICKETS.md`, "Evidence".

Work the **frontier**: any ticket whose blockers are all done. For a purely linear chain that means top to bottom.

Do NOT close or modify any parent issue.

<local-ticket-template>

# <NN>: <Ticket title>

Type: task
Status: open
Blocked by: None — can start immediately

**What to build:** the end-to-end behaviour this ticket makes work, from the user's perspective, not a layer-by-layer implementation list.

## Done when

- [ ] Acceptance criterion 1
- [ ] Acceptance criterion 2
- [ ] (manual) Do: <what the owner does> → Expect: <what the owner should see>
  - needs: mac stable

</local-ticket-template>

<issue-template>

## Parent

A reference to the parent issue on the tracker (if the source was an existing issue, otherwise omit this section).

## What to build

The end-to-end behaviour this ticket makes work, from the user's perspective, not layer-by-layer implementation.

## Acceptance criteria

- [ ] Criterion 1
- [ ] Criterion 2

## Blocked by

- A reference to each blocking ticket, or "None (can start immediately)". Omit this section when blockers were set as native edges.

</issue-template>

In either form, avoid specific file paths or code snippets: they go stale fast. Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it and note briefly that it came from a prototype. Trim to the decision-rich parts, not a working demo, just the important bits.

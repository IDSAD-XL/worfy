---
name: to-spec
description: "Turn the current conversation into a spec and publish it to the project issue tracker: no interview, just synthesis of what you've already discussed."
disable-model-invocation: true
---

This skill takes the current conversation context and codebase understanding and produces a spec. Do NOT interview the user; just synthesize what you already know.

The issue tracker is the ticket folder of the worfy project profile: `"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.root`; its format and operations are in `${CLAUDE_PLUGIN_ROOT}/bin/TICKETS.md`, section "Wayfinding operations". If the project has no profile, suggest `/worfy:connect-project`.

## Process

1. Explore the repo to understand the current state of the codebase, if you haven't already. Use the project's domain glossary vocabulary throughout the spec, and respect any ADRs in the area you're touching.

2. Sketch out the seams at which you're going to test the feature. Existing seams should be preferred to new ones. Use the highest seam possible. If new seams are needed, propose them at the highest point you can. The fewer seams across the codebase, the better - the ideal number is one.

Check with the user that these seams match their expectations.

3. Write the spec using the template below and fill its Waves section (step 4), then publish it to the project issue tracker. It carries no label.

4. Fill the Waves section of the spec: on "run wave N of epic X" `/worfy:epic-wave` takes the tickets of row N of this table. A wave is the set of tickets that run at the same time, one agent each. A row holds the wave number, counted from 1; the ticket numbers as the ticket files spell them, joined by a comma and a space (`05, 06`); and why these tickets go together. Tickets of one wave do not wait for each other: none names another in its `Blocked by:` line, and they share no file of their trail section (the heading `"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.trail_section` prints). The waves follow the order of dependencies: a ticket's wave comes after the waves of all its blockers. If the tickets are not cut yet, publish the section with the header and separator rows only: `/worfy:to-tickets` fills the table once it has written them, from their `Blocked by:` lines; for "run wave N" the preflight runs tickets that share files one after the other.

<spec-template>

## Problem Statement

The problem that the user is facing, from the user's perspective.

## Solution

The solution to the problem, from the user's perspective.

## User Stories

A LONG, numbered list of user stories. Each user story should be in the format of:

1. As an <actor>, I want a <feature>, so that <benefit>

<user-story-example>
1. As a mobile bank customer, I want to see balance on my accounts, so that I can make better informed decisions about my spending
</user-story-example>

This list of user stories should be extremely extensive and cover all aspects of the feature.

## Implementation Decisions

A list of implementation decisions that were made. This can include:

- The modules that will be built/modified
- The interfaces of those modules that will be modified
- Technical clarifications from the developer
- Architectural decisions
- Schema changes
- API contracts
- Specific interactions

Do NOT include specific file paths or code snippets. They may end up being outdated very quickly.

Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it within the relevant decision and note briefly that it came from a prototype. Trim to the decision-rich parts, not a working demo, just the important bits.

## Testing Decisions

A list of testing decisions that were made. Include:

- A description of what makes a good test (only test external behavior, not implementation details)
- Which modules will be tested
- Prior art for the tests (i.e. similar types of tests in the codebase)

## Out of Scope

A description of the things that are out of scope for this spec.

## Waves

The order in which the tickets run, one row per wave (step 4 of the process); replace the example rows.

| Wave | Tickets | Why |
| --- | --- | --- |
| 1 | 01, 02 | no blockers; no shared file |
| 2 | 03 | blocked by 01 |

## Further Notes

Any further notes about the feature.

</spec-template>

# worfy Harness — orchestrator rules

The short form, for a folder no project profile covers: `${CLAUDE_PLUGIN_ROOT}/bin/profile` exits `3`
there, or `1` on a machine with no Harness registry at all.

## No project profile

Say so once, then fall back: no qmd query, no ticket CLI, look for a state file in the repo and ask
before creating one.

## Answering, not exploring

A question, not a code change, is not a ticket. Answer it first — best answer now, with a
confidence level and what is shaky about it — then look for facts that would prove it wrong, and
keep the hypothesis apart from what you verified. Asked how much or how many, lead with the number
and caveat afterwards.

## Phase 2 — review before reporting

**No profile — no reviewer by default.** Run no `worfy:reviewer` agent unless the user asks for a
review; a ticket naming a review depth counts as asking. Run the project's tests yourself and say
in one line of the report that no subagent reviewed the change, and why.

## Phase 3 — status block

<!-- status-block -->
A turn that does work ends with a four-line status block after the prose. Its labels are fixed
English tokens worfy parses; the text after each follows the language of reports:

    — Stage: <one plain phrase naming the stage>
    — Now: <what is true right now>
    — Next: <the single next step>
    — Waiting: <what is needed from the user, or "nothing">

Only verified state goes in. Skip it on purely conversational turns.
<!-- /status-block -->

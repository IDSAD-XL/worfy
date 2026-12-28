#!/usr/bin/env node
// UserPromptSubmit, and PreToolUse of the tool that starts a Subagent: while this computer is short of memory, one line
// of context says so and that no new agent is started now. Dozens of agents, each with its own type check and lint, once
// took all the memory of a computer, and the system stopped every app of the person.
//
// Prints, on stdout,
//   {"hookSpecificOutput":{"hookEventName":"<event>","additionalContext":"<the line>"}}
// while memoryIsLow (lib/computer-memory.cjs) holds; otherwise nothing. The exit code is always 0 and no call is ever
// refused: what the agents that do start may take is bounded by the queue of the heavy checks (bin/heavy), and a refusal
// on a computer that stays short of memory for another reason would hold the work for good.
//
// It costs one read of the memory (on macOS the program vm_stat, some ms) per prompt and per started Subagent.
// Tests: test/contract/harness-heavy-queue.test.ts.

import fs from "node:fs"
import { memoryIsLow, readMemory, sayMemory } from "../lib/computer-memory.cjs"

try {
    const event = JSON.parse(fs.readFileSync(0, "utf8"))?.hook_event_name
    const memory = readMemory()
    if (typeof event === "string" && memoryIsLow(memory))
        process.stdout.write(
            JSON.stringify({
                hookSpecificOutput: {
                    hookEventName: event,
                    additionalContext:
                        `Memory of this computer is short: ${sayMemory(memory)}. Start no new agent while others of yours work: wait for one to end, ` +
                        "then start the next. With none at work go on with one at a time. Say so to the user in one line.",
                },
            }) + "\n"
        )
} catch {
    /* no input, or not JSON: nothing to say */
}

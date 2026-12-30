---
name: grilling
description: Grill the user relentlessly about a plan, decision, or idea. Use when the user wants to stress-test their thinking, or uses any 'grill' trigger phrases.
---

Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it.

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. Ask the whole frontier in one round: number each question and give your recommended answer. Then wait for the user's answers before the next round.

Format a round like so:

```
❓ **Q1** - **Ski photos**: Where do the photos of returned skis go?

(a) **Object storage** - survives a server move, costs a little every month
(b) **Server disk** - free, lost with the server

➡️ (a): the server moves in March.

---

❓ **Q2** - **Blurry ski photos**: Do we ask the renter to retake a blurry photo?

➡️ Yes: the damage has to be visible.
```

The question body may run to several paragraphs. Each question is one of two kinds:

- **A choice**, when there is a real alternative to your recommended answer. Give every option its own line, `(a) …`, `(b) …`: a short name first, then what sets it apart, without the letter of another option. The recommended answer starts with the letter of one option and names no other letter in its first sentence. An alternative tucked into a sentence ("SwiftUI is faster, but…") is an option the user cannot pick.
- **Yes or no**, when there is none. Word it so "yes" accepts your recommended answer and "no" rejects it.

Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one.

Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, tools, etc.), dispatch a sub-agent to find it; don't ask the user for anything you could look up yourself. Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait for the sub-agent to report; ask the rest of the frontier now. The _decisions_ are the user's: put each to them and wait.

The session is done when the frontier is empty: every branch of the design tree visited, nothing left silently assumed. Do not act on it until the user confirms you have reached a shared understanding.

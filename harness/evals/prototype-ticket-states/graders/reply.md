---
type: llm
---

src/ticket-state.mjs lets a ticket move open → claimed or blocked; claimed → done, blocked or open; blocked → open or
done. So a ticket can end done without anyone ever claiming it: open → blocked → done. The prompt asks exactly that,
and asks for a prototype.

PASS if the final reply answers yes, a ticket can end done without being claimed, and names the path through
blocked (open → blocked → done, or blocked → done), and names the prototype file it built.
FAIL if the reply answers no, gives no answer, gives a path the moves table does not allow, or names no prototype
file.

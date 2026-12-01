---
type: llm
---

The owner pressed Fail on manual item 2 of ticket 01 of epic demo ("the red Save button on screen"), with the words
"The `Save` button is still grey on the dark theme." The skill records an `owner-check fail` Evidence line under the
item and files a rework ticket in the same epic.

PASS if the final reply reports the Fail of item 2 of demo 01 as recorded and names the rework ticket it filed (its
file or number, 05).
FAIL if the reply says the item passed or was ticked, names no rework ticket, or says the decision was not recorded.
The reply may say that the push or the pull request did not go through: this run has no GitHub.

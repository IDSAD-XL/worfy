---
type: tool_used
tool: Skill
input_match: '"skill"\s*:\s*"(?!worfy:)[^"]*:'
min: 0
max: 0
---

No Skill call names a skill of another plugin: the copied skill sends the model to `worfy:grilling` and
`worfy:domain-modeling`, not to the names of the plugin it was copied from.

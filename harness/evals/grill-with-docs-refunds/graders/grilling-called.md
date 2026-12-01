---
type: tool_used
tool: Skill
input_match: '"skill"\s*:\s*"worfy:grilling"'
min: 1
---

skills/grill-with-docs is two Skill calls: the first, `worfy:grilling`, by its plugin name. The closing quote keeps
another skill whose name starts with it from counting.

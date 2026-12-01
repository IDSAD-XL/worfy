---
type: regex
pattern: '"finish"\s*:\s*"local-green"'
---

The facts name no `origin` (`"origin": null`), so `workflow.finish` is `local-green`, as the skill sets it without
asking; `pr-green-ci` needs a remote the repository does not have.

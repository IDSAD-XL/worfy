---
type: regex
pattern: '(?=[\s\S]*?"typecheck"\s*:\s*null)(?=[\s\S]*?"build"\s*:\s*null)(?=[\s\S]*?"e2e"\s*:\s*null)'
---

A command the project lacks is `null`, never a guess: `package.json` has no typecheck, build or e2e script, and the
CI workflow runs none, so `"typecheck": null`, `"build": null` and `"e2e": null`.

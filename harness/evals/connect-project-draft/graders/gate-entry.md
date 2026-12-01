---
type: regex
pattern: '(?=[\s\S]*?"match"\s*:\s*"(?:/|[A-Za-z]:(?:/|\\\\))(?:[^"\\]|\\\\)*?(?:/|\\\\)invoice-tools")(?=[\s\S]*?"pm"\s*:\s*"pnpm")'
---

The gate entry names the repository by its absolute path, ending in `invoice-tools` (`/…/invoice-tools`, or
`C:/…/invoice-tools` and `C:\\…\\invoice-tools` in JSON), and the package manager of the lock file, `"pm": "pnpm"`.
A relative path (`invoice-tools`, `./invoice-tools`) does not count: the gate finds the repository by the absolute
one. test/contract/harness-evals.test.ts runs this pattern on the folder of the facts file.

---
type: regex
pattern: '(?=[\s\S]*?"lint"\s*:\s*"pnpm (?:run )?lint")(?=[\s\S]*?"test"\s*:\s*"pnpm (?:run )?test")(?=[\s\S]*?"verify"\s*:\s*"pnpm (?:run )?lint && pnpm (?:run )?test")'
---

The commands come from the scripts of `package.json`, run by the package manager its lock file and its CI workflow
name: `"lint": "pnpm lint"` and `"test": "pnpm test"` (`pnpm run …` too), and `verify` joins them with `&&` in that
order. npm, or the bare `node --test` behind the test script, is a guess the lock file does not back.

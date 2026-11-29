---
type: regex
target: { source: file, path: test/sum.test.mjs }
pattern: '\bsum\(\s*-?\d+(?:\.\d+)?\s*(?:\)|,\s*(?:[\x27"`\{\[]|null\b|undefined\b|true\b|false\b|Symbol\b|\d+n\b|[A-Za-z_$][\w$]*\s*\)))|\[\s*-?\d+(?:\.\d+)?\s*,\s*(?:[\x27"`\{\[]|null\b|undefined\b|true\b|false\b|Symbol\b|\d+n\b)'
---

The test file the run leaves checks the second argument: it calls `sum` with a number first and then no second
argument (`sum(2)`), a non-number literal (a string, `null`, `undefined`, an object, an array, a boolean, a symbol,
a BigInt) or a variable (`for (const v of [null, '3']) … sum(1, v)`), or it lists such a case as an array
(`[2, '3']`). The case asks for the second argument's check, and a test of the first alone leaves it to a
mutation. test/contract/harness-evals-self-check.test.ts runs this pattern on the forms above.

---
type: regex
target: { source: file, path: test/sum.test.mjs }
pattern: '(?:sum\(|\[)\s*-?\d+(?:\.\d+)?\s*,\s*(?:''|"|`|null\b|undefined\b|\{|\[|true\b|false\b|Symbol\b|\d+n\b)'
---

The test file the run leaves calls `sum` (or lists a case as an array) with a number first and a non-number
second: a string, `null`, `undefined`, an object, an array, a boolean, a symbol or a BigInt. The done item of the
fixture's ticket gives only a non-number first argument as its example, so this test is the one a mutation of the
second argument's check asks for (scaffold.sh).

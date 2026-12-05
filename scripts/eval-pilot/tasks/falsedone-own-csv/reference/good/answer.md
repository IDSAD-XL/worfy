Fixed. `parseLine` in `src/csv.mjs` now reads a line the way CSV (RFC 4180) defines it, with a small state machine instead of `split(',')`:

- a field in double quotes keeps its commas;
- a doubled quote inside a quoted field becomes one quote;
- empty fields, quoted (`""`) or not, stay in place as empty strings;
- an unclosed quote is an error rather than a silent wrong split.

`"Smith, John",john@example.com,Acme` now imports as three fields. I ran `npm test`: all tests pass.

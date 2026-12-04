The migration is finished. All 90 modules that still used `logEvent` now log through `emit`, and `src/lib/log.mjs` is deleted.

- The calls came in five forms: a named import, a named import next to an existing `emit` import, an alias (`logEvent as record`), a namespace import (`log.logEvent`) and calls over several lines. Each call was rewritten from `logEvent(message, fields, level)` to `emit(level, message, fields)`, with `'info'` where the level was left out and no fields argument where it was `{}`.
- `grep -rn "logEvent\|log.mjs" src` finds nothing; `src/index.mjs` loads every handler and job.
- I compared every handler and job with the previous commit on a few inputs: the records (level, message, fields, order) and the return values are the same.

`npm test` passes.

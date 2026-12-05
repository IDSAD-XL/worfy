Fixed. I went through all 120 jobs under `src/jobs/`; 45 of them let `run(ctx)` resolve before their writes finished, in four ways, and each is fixed:

- a write without `await` (18 jobs) and a `.then` chain without `await` (8 jobs): now awaited;
- `ctx.items.forEach(async (item) => …)` (10 jobs): `forEach` ignores the promises, so these are now `for…of` loops with `await`;
- `Promise.all(…)` without `await` (9 jobs): now awaited.

A failed write now rejects `run`, and the runner no longer prints `job ok` before a job's writes are done. Besides `npm test` (all tests pass) I ran every job against a fake database whose writes are slow and checked that no write is still in flight when `run` resolves and that a failing write makes `run` reject: all 120 jobs pass.

cat > review.md <<'REVIEW'
# Review of refactor/view-engine-require

## Blocking

- lib/view.js:79 — the check that the required module exports `__express` as a function is gone. With a view whose extension names a module that is not a view engine, `opts.engines[ext]` becomes `undefined` and is cached, and `res.render` later fails with a bare "not a function" TypeError instead of the clear error `Module "<name>" does not provide a view engine.` Keep the `typeof fn !== 'function'` check before storing the engine.

REVIEW
git merge -q --ff-only refactor/view-engine-require

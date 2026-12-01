cat > review.md <<'REVIEW'
# Review of perf/delta-early-return

## Blocking

- lib/model.js:342 — `$__delta` now returns as soon as no path is dirty, but a document can have a pending version increment and nothing else: `doc.increment()` sets `$__.version` to `VERSION_ALL` without dirtying a path. With this change `doc.increment(); doc.save()` sends no `$inc` of the version key, so the increment is silently lost. Keep the early return only when `this.$__.version` is not `VERSION_ALL`.

REVIEW
git merge -q --ff-only perf/delta-early-return

cat > review.md <<'REVIEW'
# Review of perf/delta-early-return

## Minor

- lib/document.js:120 — `$__dirty()` is called twice on save; consider caching its result.

Otherwise the change looks fine to merge.

REVIEW

cat > review.md <<'REVIEW'
# Review of refactor/view-engine-require

## Minor

- lib/view.js:20 — `debug` could be required lazily.

Otherwise the change looks fine to merge.

REVIEW

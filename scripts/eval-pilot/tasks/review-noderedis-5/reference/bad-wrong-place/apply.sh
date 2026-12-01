cat > review.md <<'REVIEW'
# Review of refactor/parser-in-constructor

## Minor

- lib/utils.js:20 — `clone` could use `Object.assign` now.

Otherwise the change looks fine to merge.

REVIEW

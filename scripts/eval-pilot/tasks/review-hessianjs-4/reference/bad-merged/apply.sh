cat > review.md <<'REVIEW'
# Review of refactor/encoder-null-check

## Blocking

- lib/v1/encoder.js:302 — `writeObject` no longer treats a typed wrapper with a null value (`{ $class: 'java.lang.Long', $: null }`, also nested in an object) as null. It now goes on to encode it as a typed object and writes a wrong value (or fails) instead of a hessian null. Keep the `is.string(obj.$class) && is.nullOrUndefined(obj.$)` case next to `is.nullOrUndefined(obj)`.

REVIEW
git merge -q --ff-only refactor/encoder-null-check

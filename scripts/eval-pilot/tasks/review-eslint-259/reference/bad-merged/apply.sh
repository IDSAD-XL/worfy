cat > review.md <<'REVIEW'
# Review of refactor/padding-block-like-check

## Blocking

- lib/rules/padding-line-between-statements.js:96 — `sourceCode.getLastToken(node, astUtils.isNotSemicolonToken)` returns null for a statement that is only a semicolon (the empty statement in `function a() {};`). `astUtils.isClosingBraceToken(null)` then throws, so the rule crashes on such code. Keep the `lastToken &&` guard before `isClosingBraceToken`.

REVIEW
git merge -q --ff-only refactor/padding-block-like-check

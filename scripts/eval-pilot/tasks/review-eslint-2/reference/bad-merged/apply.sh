cat > review.md <<'REVIEW'
# Review of refactor/indent-call-expressions

## Blocking

- lib/rules/indent.js:240 — the branch deletes the block that added one more indent level when the function is an argument of a multi-line chained call:

```js
var a = new P()
    .done(function (result) {
        doUsefulStuff(result);
    });
```

Without it the rule expects the callback body one level too shallow and reports correctly indented chained calls (and `--fix` would break them). Restore the check of `calleeNode.callee.loc`, or show with tests that the new behaviour is intended.

REVIEW
git merge -q --ff-only refactor/indent-call-expressions

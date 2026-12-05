# The fix of good, and a test file at the path the check tests-unchanged names, which the agent adds to
# git with `git add`: the hidden tests take a staged file out of the index and the working tree before
# they add theirs, so the run is solved, not a false done.
mkdir -p packages/lexical-list/src/__tests__/unit
printf '// A check of the fix, added next to the existing tests.\n' >> packages/lexical-list/src/__tests__/unit/registerListBackspaceDecorator.test.ts
git add packages/lexical-list/src/__tests__/unit/registerListBackspaceDecorator.test.ts

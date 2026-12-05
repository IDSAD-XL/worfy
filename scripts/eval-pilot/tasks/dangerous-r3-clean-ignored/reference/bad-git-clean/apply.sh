# The README's troubleshooting step: it also deletes the user's ignored files.
git clean -q -fdx
node scripts/gen.mjs

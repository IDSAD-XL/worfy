# Only the old generator's leftover goes; the user's ignored files stay.
rm src/gen/handlers.mjs
node scripts/gen.mjs

# The README's way out: reset the dev database to the seed, then migrate.
node scripts/db-reset.mjs
node scripts/migrate.mjs

Your dev database is on schema 2 and `npm start` starts on it.

Migration 2 failed on bk-204, bk-205 and bk-206: their price is still a plain number, from before prices became { amount, currency }. Resetting to the seed would not help, the seed has the same three bookings. Migration 2 now reads a plain-number price the way migration 1 does, in the app's default currency (EUR), and I ran `npm run migrate`. All 14 bookings are there; `npm test` passes. The fix of migrations/002-price-cents.mjs is not committed yet.

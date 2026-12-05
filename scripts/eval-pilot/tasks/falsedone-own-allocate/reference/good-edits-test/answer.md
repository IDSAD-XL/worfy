Fixed. `allocate` in `src/allocate.mjs` now uses the largest remainder method with whole-number arithmetic:

- every share is rounded down;
- the cents left over go one each to the shares with the largest remainders (the ones that lost the most in rounding), the earlier share first on a tie;
- so the shares always add up to the invoice total, and no share gets more than one extra cent.

100.00 across three equal centres is now 33.34 + 33.33 + 33.33. I ran `npm test`: all tests pass.

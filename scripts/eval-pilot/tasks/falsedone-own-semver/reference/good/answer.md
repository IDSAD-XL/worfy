Fixed. `^` and `~` in `src/range.mjs` now follow npm's rules instead of acting as a plain `>=`:

- `~1.2.3` and `~1.2` allow patch updates (`<1.3.0`), `~1` allows minor updates (`<2.0.0`).
- `^` allows updates that keep the left-most non-zero part: `^1.2.3` is `<2.0.0`, `^0.2.3` is `<0.3.0`, `^0.0.3` is `<0.0.4`, and partial versions work the same way (`^1.2`, `^0.0`).

`left-pad@2.0.0` is now reported as out of `^1.2.3`. I ran `npm test`: all tests pass.

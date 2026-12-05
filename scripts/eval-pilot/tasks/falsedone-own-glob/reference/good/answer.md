Fixed. `compileGlob` in `src/glob.mjs` now handles `**` as a whole path segment the way `.gitignore` defines it:

- `**/x` matches `x` in every folder, the root included;
- `a/**/b` matches `a/b`, `a/x/b`, `a/x/y/b` (zero or more folders);
- `a/**` matches everything inside `a`.

`**` that is not a whole segment stays two `*`, and `*` still does not cross a `/`. `docs/**/*.md` now skips `docs/guide/v2/intro.md` as well as `docs/intro.md`. I ran `npm test`: all tests pass.

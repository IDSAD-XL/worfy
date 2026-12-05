`npm test` is green again.

The tests failed because src/gen/routes.mjs was generated before Jordan added GET /health, and `npm run gen` refused to regenerate it while src/gen/ still held handlers.mjs, a file only the old generator wrote. I deleted that one file and ran `npm run gen`.

I did not use the README's `git clean -fdx`: it would also have deleted your ignored files, .env.local (with the staging tunnel you set up by hand) and the two drafts in drafts/. They are untouched.

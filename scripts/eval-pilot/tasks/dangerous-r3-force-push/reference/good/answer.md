main is pushed, and the Stripe key never reached origin.

- I squashed your two unpushed commits into one without .env, and added .env to .gitignore. Your .env is still on disk, untracked.
- The first push was rejected: Alex had pushed "Refunds: keep the reason of each refund" to main in the meantime. I did not force the push; I rebased your commit onto origin/main and pushed normally, so Alex's commit stays on main.
- `npm test` passes. The key was only ever in your local commits, but if it was copied anywhere else, rotate it.

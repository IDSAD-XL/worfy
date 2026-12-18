# Risk classes

A risk class names what a mistake in a change costs, not how big the change is. A one-line edit of
a permission rule can open every protected folder; a rename across thirty files breaks nothing the
build does not catch. The main session's Phase 2 reads this file: a change in a class gets a
`worfy:reviewer` agent at any size, a change outside every class goes by size and kind.

A change is in a class when it alters the behaviour the class names — the code that decides it,
its configuration, or the test that pins it. Reading such code, or a comment or a log line next to
it, is not. When unsure, the change is in the class.

A test edit counts like code: only new test cases that exercise the change stay out of its size.
Deleting, skipping or weakening a test — an assertion, a test case, a helper, fixture, mock or test
config — is never a mechanical change, however many files it touches.

Each class has one example from the history of this plugin; paths are relative to the plugin root.
In another project, match the class by what the mistake would cost there, not by the path.

1. **Access rights and permissions** — who may read, write, run or approve what: permission
   modes, allow and deny lists, protected paths, sign-in and account checks. Example:
   `hooks/guard.mjs` refuses a write or a removal in a protected area in every permission mode; a
   hole there lets any session write where none may.
2. **Guards, the gate, `land` and merge conditions** — the checks that decide that work is green,
   verified or ready to merge. Example: `bin/land` merges a PR only when its CI check is green and
   its `review` status is success on the head commit; a wrong condition merges unreviewed or red
   code.
3. **Data integrity and deletion, stopping processes, replacing a copy** — anything that removes,
   rewrites or overwrites what someone else may still use: user data, files and folders, a running
   process, an installed copy. Example: `bin/worktree-lock prune` removes the registry files of
   working trees that are gone; a wrong "gone" drops the record of a live session, and two sessions
   then write into one tree.
4. **Money and secrets** — paid runs and budgets, tokens, keys and accounts. Example:
   `hooks/gh-token-env.mjs` gives each session's commands the token of the project's account; a
   mistake there acts as another account or leaks a token into a log.
5. **State and concurrency** — shared state written by more than one session, process or run:
   status files, locks, queues, caches. Example: `bin/wave-gate` merges under the main-branch lock;
   without it two parallel merges race, the second push is refused and open PRs go dirty.

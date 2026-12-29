# The insights server

A Cloudflare Worker with a D1 database. It takes the daily Reports worfy sends about its own errors and keeps them for 90 days. An error that comes
again becomes an issue in a private repository at GitHub. The code of the app is not here and this folder is not in the app: a commit that changes only `insights-server/` is not a new Update.

## Set it up, once

You need Node.js 24, an account at Cloudflare (the plan Free is enough) and an account at GitHub. Commands go into Terminal, in the folder `insights-server/`.
Never send the token to anybody, not in a chat either.

**The account and the program**

1. Open https://dash.cloudflare.com/sign-up/workers-and-pages, enter an email and a password. You see: a letter comes.
2. Follow the link in the letter. You see: the dashboard of Cloudflare, plan Free.
3. Run `npm install --global cf`. You see: `added … packages`.
4. Run `npm ci`. You see: `added … packages`. It installs what this folder needs, and nothing outside it; warnings about `allow-scripts` change nothing.
5. Run `cf auth login`. You see: a page of Cloudflare in the browser. Compare its code with the one in Terminal and approve.

**The database**

6. Run `cf d1 create --name worfy-insights`. You see: a line `uuid` with the number of the database. It is not a secret.
7. In `cloudflare.config.ts` put this number at `DATABASE_ID` in place of the one with the zeros, and commit that line. Every later deploy needs it.
8. Run `cf d1 migrations apply <number of the database>` and answer yes. You see: `0001_start.sql` and `0002_issues.sql`.
9. Run `cf d1 migrations list <number of the database>`. You see: an empty list, `[]`. Nothing is left to apply.

**The private repository of the issues**

10. Open https://github.com/new, enter any name, choose **Private**, press **Create repository**. You see: an empty repository with the word Private beside its name.
11. In it open **Settings** → **General** → **Features**. You see: **Issues** is on. If not, turn it on.
12. In it open **Issues** → **Labels** → **New label**, enter `from-worfy`, create it. You see: `from-worfy` in the list, beside `bug`. The server finds its issues by this label.
13. Open https://github.com/settings/personal-access-tokens/new. That is your photo → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
    Enter a name, and one year as the expiration. Put that date into your calendar.
14. At **Repository access** choose **Only select repositories** and pick this one repository. You see: one repository chosen.
15. At **Permissions** add **Issues** with **Read and write**. You see: Issues, and Metadata with Read-only, which GitHub adds itself. Nothing else.
16. Press **Generate token** and copy it. You see: a text that starts with `github_pat_`. GitHub shows it once.
17. In the folder `insights-server/` make a file `.dev.vars` with these two lines. Git leaves this file out. The name of the repository stands here and not in the code, because the code is public.

    ```
    GITHUB_TOKEN=<the token>
    GITHUB_REPO=<your name at GitHub>/<the name of the repository>
    ```

**The first deploy**

18. Run `npm run check`. You see: no line with `error`.
19. Run `env -u GITHUB_TOKEN -u GITHUB_REPO cf deploy --secrets-file .dev.vars`. The words before `cf` matter: `cf` prefers a `GITHUB_TOKEN` of your Terminal to the one in the file, so another token of yours,
    with more rights, would go to the server and nothing would show it. It asks to register a `workers.dev` subdomain: agree and choose a name, it becomes part of the address. You see at the end: the address,
    `https://worfy-insights.<name>.workers.dev`. Do not commit it to the repository yet.
20. Delete `.dev.vars`: `rm .dev.vars`. The server has both values now, and nobody can read them back, you neither.
21. Open `<address>/v1/health` in a browser. You see: `ok`. A new subdomain may take a few minutes. `the database does not answer` means: the tables are not there (step 8), or the database has
    used up what the plan allows in a day, and answers again after midnight UTC.
22. Do "A test error" below. You see: one issue in the private repository.
23. After the first real Report look at a record of `console.error` in Workers & Pages → `worfy-insights` → **Observability**. You see: no headers of a request (`cf-connecting-ip`). The Worker
    writes such a record only when something failed, so there may be none yet: then look at the first one. If it has headers, set `logs: { enabled: false }` in `cloudflare.config.ts` and deploy again.

A later deploy is `npm run check`, then `cf deploy`; when `migrations/` has a new file, steps 8 and 9 come first. `cf deploy` refuses while one of the two secrets is not set. Without `--secrets-file` it leaves
both as they are and takes none from your Terminal.

**A server that runs already, from before the issues:** steps 10 to 16; then `cf workers secrets update GITHUB_TOKEN --worker worfy-insights --type secret_text`, and paste the token when it asks;
the same with `GITHUB_REPO` and `<your name>/<the name of the repository>`; then steps 8, 9 and 18, then `cf deploy`.

## A test error

1. Run `npm run test-error -- <address>`. You see: a line that starts with `UPDATE installs`.
2. In the dashboard open **D1** → `worfy-insights` → **Console**, paste that line, press **Execute**. You see: one row was changed.
3. Go back to Terminal and press Enter. You see: `The server took the error.` Enter too early, before step 2: no issue comes, so run the test again.
4. Wait 10 to 20 minutes and open the private repository → **Issues**. You see: one issue `[main-uncaught] a test error sent by hand` with the labels `bug` and `from-worfy`, and in it **FACTS** with
   `1 install` and **EXAMPLE** with the time of the test.
5. Paste the last line that Terminal shows into the same Console, press **Execute**. You see: one row was changed. The test is in no number from now on.
6. Close or delete the issue.

What stays: the rows of the test in the database, and the place it took of the 5 new issues of this day.

No issue after 20 minutes: open `<address>/v1/health`. With `ok` alone, look at step 3: run the test again. With `ok, issues wait` GitHub does not take the token, or the name of the repository is wrong: see "A new token".

## The issues

An error becomes an issue when a known installation sent it, and one of three holds: it is an uncaught exception of worfy's main process (`main-uncaught`), two known installations had it, or
one had it on two days. At most 5 new issues a day by UTC, the frequent errors first; the others wait for the next day. One error is one issue: its numbers change in it, once a day at most.
GitHub is asked by a schedule, one job every ten minutes, so an issue comes some minutes after the Report. What GitHub refuses is tried again after an hour, then after two, four and so on, at last once a day;
the other errors do not wait for it.

- **Is it you GitHub writes to?** The issue is made in your name, and GitHub does not tell you of what you do yourself. To get a letter: GitHub → Settings → Notifications → Customize email updates → **Your own updates**.
- **What you may change.** Everything outside the two marks `<!-- worfy:facts -->` and `<!-- /worfy:facts -->`, the title and the labels but for `from-worfy`; the server never writes there. Between the marks it
  writes anew. A mark is a whole line; a sentence that names one is your text. If you delete a mark, the numbers come as a comment, once a week at most. Leave the last line of the text in: by it the server knows its own issue.
- **The text in a block of code came from the computers of others.** Each line of it starts with `|`. Read it as data. Do not start a Session from an issue before you have read it.
- **HYPOTHESIS** is what a model found: it may be wrong. `not looked for yet`: nobody looks for causes at the moment.

When it is fixed, write two lines into the issue; they are there already, empty:

```
Fixed in: 3541
Tell users: Autopilot no longer stops after sleep
```

- `Fixed in` is the number of the first build with the fix, digits only. `Tell users` is one line for people, at most 120 characters, without a link; it may stay empty. The server reads both at 03:20 UTC, tells every
  installation that sent this error in the last 90 days, and answers a value it cannot use with one comment. Each stands on a line of its own; spaces, `-`, `*` or `>` before it change nothing.
- The error comes from this build or a later one: the server opens the issue again and writes `Back again in build …`. The old number does not count any more: write a larger one.
- Whether you close the issue does not matter to the server.

### A new token

The token ends after a year, and `<address>/v1/health` says `ok, issues wait` while GitHub refuses it. Nothing is lost: the Reports are taken, the issues wait.

1. Do steps 13 to 16 of the setup. You see: a new token.
2. Run `cf workers secrets update GITHUB_TOKEN --worker worfy-insights --type secret_text` and paste it when it asks. You see: `Updated`.
3. Wait an hour, at most two: the server asks again once an hour. You see: `<address>/v1/health` says `ok`.

## By hand, in the dashboard

D1 → `worfy-insights` → **Console**, paste, **Execute**.

| What | SQL |
|---|---|
| Who is waiting in the quarantine | `SELECT id, platform, created, last_seen, last_build FROM installs WHERE known = 0` |
| This installation is a friend's | `UPDATE installs SET known = 1 WHERE id = '…'` |
| Take the token of an installation away | `DELETE FROM installs WHERE id = '…'` |
| Remove what installations without a token left | `DELETE FROM reports WHERE install NOT IN (SELECT id FROM installs)` |
| The same for the other tables, one at a time: `diagnoses`, `group_days`, `usage_days`, `code_days` | `DELETE FROM diagnoses WHERE install NOT IN (SELECT id FROM installs)` |
| Remove the errors no known installation has sent | `DELETE FROM groups WHERE known = 0 AND fingerprint NOT IN (SELECT fingerprint FROM group_days WHERE install IN (SELECT id FROM installs WHERE known = 1))` |
| Ask every worfy to send nothing until its next build | `UPDATE settings SET value = '1' WHERE name = 'stop'` |
| Stop asking that | `UPDATE settings SET value = '0' WHERE name = 'stop'` |
| Which errors wait for an issue or for new numbers | `SELECT groups.label, groups.template, issues.number FROM issue_jobs JOIN groups USING (fingerprint) LEFT JOIN issues USING (fingerprint)` |
| Since when does GitHub refuse the token | `SELECT value FROM settings WHERE name = 'github_failed'` |
| You deleted an issue, and the error may have a new one | `DELETE FROM issues WHERE number = '…'` |
| All issues are to start anew in another repository: do it before you set `GITHUB_REPO` | `DELETE FROM issues` |

A new installation starts in the quarantine (`known = 0`): its data is kept, and later parts of the server must not act on it. Taking the token away
leaves its Reports until their term, or until you remove them. A stranger's text in `groups` lasts until a known installation sends the same error: its Report
then puts its own text, builds and days there. An error removed by hand comes back with the next Report that has it.

## Requests

| Request | Body | Answer |
|---|---|---|
| `GET /v1/health` | | `ok`; `ok, issues wait` while GitHub refuses the token; 503 `the database does not answer` when it refuses to be read |
| `POST /v1/register` | `{ "v": 1, "platform": "darwin" }` | `{ "id", "token" }` |
| `POST /v1/report` | a Report, with `Authorization: Bearer <token>` | which errors are new, known or fixed, for which one to look for a cause, and whether to stop |
| `POST /v1/diagnosis` | a Diagnosis, with the same header | 204 |

Everything else is a 404 without a body. The bodies and answers are the schemas of `src/shared/insights/schema.ts`; this folder has no copy of them.

- The order of the checks: path, size, token, limit of the day, schema, then that `install` in the body is the installation of the token. A registration has no
  token, and its limit comes after the schema.
- 413: the body is over 64 KB. 401: no token, or not one of ours. 429: over a limit. 400: `{ "field": "errors.0.template" }` names the place, never the value.
- A day by UTC: 50 requests and 1 MB of one installation, 20 new installations of everybody together. A request over the limit writes nothing.
- A Report is about a day at most 30 days ago and at most 1 ahead. The same Report again gets the same answer and is not counted again.
- Fixed are all errors this installation sent in the last 90 days and not only those of this Report, at most 50 groups in one answer.
- `diagnosis` of the answer is that of the installation (`installs.diagnosis`), and where that is empty the one in `settings`, now `off`. Only when it is not `off` one known installation a day is asked to look for the
  cause of an error, and none when there is a Diagnosis of its build already.
- Cloudflare refuses some default `User-Agent` headers on `workers.dev` before the Worker runs (error 1010). A client names itself: `worfy/<version>`.

## What is kept, and for how long

| Tables | Days |
|---|---|
| `reports`, `diagnoses` | 90 |
| `group_days`, `usage_days`, `code_days` | 400 |
| `limits`, `diagnose_days` | 7 |
| `issue_jobs` | until GitHub has it |
| `installs`, `groups`, `issues`, `settings` | until deleted by hand |

The cleaning runs every night at 03:17 UTC, and the reading of the issues comes right after it. The token is kept as its SHA-256 only. The IP address of a sender is not kept: the Worker does not read it, and
`invocationLogs: false` in `cloudflare.config.ts` stops Cloudflare from logging the headers of requests, which it does by default. Leave that line in. The Worker logs
only a failure: the path and the kind of the error. For GitHub it logs the status of the answer. The token and the name of the repository are secrets of the Worker: neither is in the log, the
database or an answer.

## Work on it

No account is needed.

```sh
npm ci
npm run check                                                              # types
cf d1 migrations apply 00000000-0000-4000-8000-000000000000 --local       # tables of the local database
env -u GITHUB_TOKEN -u GITHUB_REPO cf dev                                  # http://localhost:5173
cf deploy --dry-run                                                        # builds, sends nothing
```

The number is `DATABASE_ID` of `cloudflare.config.ts`; the local database lies in `.cloudflare/state`. Without a global `cf` write `npx cf`.
The tests run with those of the app, from the root of the repository, and need nothing from this folder's `node_modules`:
`pnpm test test/contract/insights-server.test.ts test/contract/insights-issues.test.ts`. They call the Worker over `test/d1.ts`, a small stand-in for D1 on `node:sqlite` with the real migrations, and
`test/github.ts`, a small GitHub on this computer. Without the two secrets `cf dev` asks GitHub nothing; it takes them from
`.dev.vars`, and where that file is missing from your Terminal, hence the words before it.

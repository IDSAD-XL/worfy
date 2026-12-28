# The insights server

A Cloudflare Worker with a D1 database. It takes the daily Reports worfy sends about its own errors and keeps them for 90 days. The code of the
app is not here and this folder is not in the app: a commit that changes only `insights-server/` is not a new Update.

## Set it up, once

You need Node.js 24 and an account at Cloudflare; the plan Free is enough. Run the commands in Terminal, in the folder `insights-server/`.

1. **Account.** Open https://dash.cloudflare.com/sign-up/workers-and-pages, enter an email and a password, follow the link in the letter. Plan: Free.
2. **Program.** Run `npm install --global cf`, then `npm ci`: it installs what this folder needs, and nothing outside it; its warnings about
   `allow-scripts` change nothing. Then run `cf auth login`. A page of
   Cloudflare opens: compare the code with the one in Terminal and approve.
3. **Database.** Run `cf d1 create --name worfy-insights`. The answer has a line `uuid`: the number of the database, not a secret. Put it into
   `cloudflare.config.ts`, at `DATABASE_ID`, in place of the number with the zeros, and commit that line: every later deploy needs it.
4. **Tables.** Run `cf d1 migrations apply <number of the database>`. It asks once whether to continue. The answer lists `0001_start.sql`. Check:
   `cf d1 migrations list <number of the database>` prints an empty list, `[]`: nothing is left to apply.
5. **First deploy.** Run `npm run check`, it must end without an error, then `cf deploy`. A new account has no address yet, so `cf` offers to register a `workers.dev` subdomain: agree and choose a name, it becomes
   part of the address. The end of the output is the address, `https://worfy-insights.<name>.workers.dev`. Do not commit it to the repository yet.
6. **Check.** Open `<address>/v1/health` in a browser: it says `ok`. A new subdomain may take a few minutes to answer. This says
   that the Worker runs, not that the tables are there: it does not read the database. Step 4 has the check of the tables.
7. **After the first Report.** Look once at a record of `console.error` in Workers Logs: Workers & Pages → `worfy-insights` → **Observability**. It must not
   carry the headers of a request (`cf-connecting-ip`). The Worker writes such a record only when something failed, so there may be none yet: then look at the
   first one. If it has headers, set `logs: { enabled: false }` in `cloudflare.config.ts` and deploy again.

There is no secret in these steps. A later deploy is `npm run check`, then `cf deploy`; when `migrations/` has a new file, step 4 comes first.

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

A new installation starts in the quarantine (`known = 0`): its data is kept, and later parts of the server must not act on it. Taking the token away
leaves its Reports until their term, or until you remove them. A stranger's text in `groups` lasts until a known installation sends the same error: its Report
then puts its own text, builds and days there. An error removed by hand comes back with the next Report that has it.

## Requests

| Request | Body | Answer |
|---|---|---|
| `GET /v1/health` | | `ok` |
| `POST /v1/register` | `{ "v": 1, "platform": "darwin" }` | `{ "id", "token" }` |
| `POST /v1/report` | a Report, with `Authorization: Bearer <token>` | which errors are new, and whether to stop |
| `POST /v1/diagnosis` | a Diagnosis, with the same header | 204 |

Everything else is a 404 without a body. The bodies and answers are the schemas of `src/shared/insights/schema.ts`; this folder has no copy of them.

- The order of the checks: path, size, token, limit of the day, schema, then that `install` in the body is the installation of the token. A registration has no
  token, and its limit comes after the schema.
- 413: the body is over 64 KB. 401: no token, or not one of ours. 429: over a limit. 400: `{ "field": "errors.0.template" }` names the place, never the value.
- A day by UTC: 50 requests and 1 MB of one installation, 20 new installations of everybody together. A request over the limit writes nothing.
- A Report is about a day at most 30 days ago and at most 1 ahead. The same Report again gets the same answer and is not counted again.
- Cloudflare refuses some default `User-Agent` headers on `workers.dev` before the Worker runs (error 1010). A client names itself: `worfy/<version>`.

## What is kept, and for how long

| Tables | Days |
|---|---|
| `reports`, `diagnoses` | 90 |
| `group_days`, `usage_days`, `code_days` | 400 |
| `limits` | 7 |
| `installs`, `groups`, `settings` | until deleted by hand |

The cleaning runs every night at 03:17 UTC. The token is kept as its SHA-256 only. The IP address of a sender is not kept: the Worker does not read it, and
`invocationLogs: false` in `cloudflare.config.ts` stops Cloudflare from logging the headers of requests, which it does by default. Leave that line in. The Worker logs
only a failure: the path and the kind of the error.

## Work on it

No account is needed.

```sh
npm ci
npm run check                                                              # types
cf d1 migrations apply 00000000-0000-4000-8000-000000000000 --local       # tables of the local database
cf dev                                                                     # http://localhost:5173
cf deploy --dry-run                                                        # builds, sends nothing
```

The number is `DATABASE_ID` of `cloudflare.config.ts`; the local database lies in `.cloudflare/state`. Without a global `cf` write `npx cf`.
The tests run with those of the app, from the root of the repository, and need nothing from this folder's `node_modules`:
`pnpm test test/contract/insights-server.test.ts`. They call the Worker over `test/d1.ts`, a small stand-in for D1 on `node:sqlite` with the real migrations.

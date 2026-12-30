# The insights server

A Cloudflare Worker with a D1 database. It takes the daily Reports worfy sends about its own errors and keeps them for 90 days. An error that comes
again becomes an issue in a private repository at GitHub, and a model can look for its cause. With a key of yours it tells you the numbers of a week. The code of the app is not here and this folder is not in the app: a commit that changes only `insights-server/` is not a new Update.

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
8. Run `cf d1 migrations apply <number of the database>` and answer yes. You see: `0001_start.sql`, `0002_issues.sql`, `0003_diagnose.sql` and `0004_digest.sql`.
9. Run `cf d1 migrations list <number of the database>`. You see: an empty list, `[]`. Nothing is left to apply.

**The private repository of the issues**

10. Open https://github.com/new, enter any name, choose **Private**, press **Create repository**. You see: an empty repository with the word Private beside its name.
11. In it open **Settings** → **General** → **Features**. You see: **Issues** is on. If not, turn it on.
12. In it open **Issues** → **Labels** → **New label**, enter `from-worfy`, create it. You see: `from-worfy` in the list, beside `bug`. The server finds its issues by this label.
    Create `cause-right` and `cause-wrong` the same way: with them you say whether the cause in an issue was right.
13. Open https://github.com/settings/personal-access-tokens/new. That is your photo → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
    Enter a name, and one year as the expiration. Put that date into your calendar.
14. At **Repository access** choose **Only select repositories** and pick this one repository. You see: one repository chosen.
15. At **Permissions** add **Issues** with **Read and write**. You see: Issues, and Metadata with Read-only, which GitHub adds itself. Nothing else.
16. Press **Generate token** and copy it. You see: a text that starts with `github_pat_`. GitHub shows it once.
17. In the folder `insights-server/` make a file `.dev.vars` with these four lines. Git leaves this file out. The third is for "The search for causes" below: do its steps 1 to 5 now, or write `none` and do them later. The fourth is for "The numbers of a week": do its steps 1 and 2 now. The name of the repository stands here and not in the code, because the code is public.

    ```
    GITHUB_TOKEN=<the token>
    GITHUB_REPO=<your name at GitHub>/<the name of the repository>
    ANTHROPIC_API_KEY=<the key, or none>
    OWNER_KEY=<the key of the owner>
    ```

**The first deploy**

18. Run `npm run check`. You see: no line with `error`.
19. Run `env -u GITHUB_TOKEN -u GITHUB_REPO -u ANTHROPIC_API_KEY -u OWNER_KEY npm run deploy -- --secrets-file .dev.vars`. The words before `npm` matter: `cf` prefers a `GITHUB_TOKEN` of your Terminal to the one in the file, so another token of yours,
    with more rights, would go to the server and nothing would show it. It asks to register a `workers.dev` subdomain: agree and choose a name, it becomes part of the address. You see at the end: the address,
    `https://worfy-insights.<name>.workers.dev`. Do not commit it to the repository yet.
20. Delete `.dev.vars`: `rm .dev.vars`. The server has the four values now, and nobody can read them back, you neither.
21. Open `<address>/v1/health` in a browser. You see: `ok`. A new subdomain may take a few minutes. `the database does not answer` means: the tables are not there (step 8), or the database has
    used up what the plan allows in a day, and answers again after midnight UTC.
22. Do "A test error" below. You see: one issue in the private repository.
23. After the first real Report look at a record of `console.error` in Workers & Pages → `worfy-insights` → **Observability**. You see: no headers of a request (`cf-connecting-ip`). The Worker
    writes such a record only when something failed, so there may be none yet: then look at the first one. If it has headers, set `logs: { enabled: false }` in `cloudflare.config.ts` and deploy again.

A later deploy is `npm run check`, then `npm run deploy`; when `migrations/` has a new file, steps 8 and 9 come first. `npm run deploy` writes the list of the files of worfy first (`src/source-index.json`) and then runs `cf deploy`: that one alone
would send an old list. It refuses while one of the four secrets is not set. Without `--secrets-file` it leaves them as they are and takes none from your Terminal.

**A server that runs already, from before the issues:** steps 10 to 16; then `cf workers secrets update GITHUB_TOKEN --worker worfy-insights --type secret_text`, and paste the token when it asks;
the same with `GITHUB_REPO` and `<your name>/<the name of the repository>`; then the next paragraph.

**A server that runs already, from before the search for causes:** steps 1 to 6 of "The search for causes"; then steps 8, 9 and 18 here, then `npm run deploy`. Without a key yet: write `none` in its step 6.

**A server that runs already, from before the numbers of a week:** the two labels of step 12; steps 1 to 3 of "The numbers of a week"; then steps 8, 9 and 18 here, then `npm run deploy`.

## A test error

1. Run `npm run test-error -- <address>`. You see: a line that starts with `UPDATE installs`.
2. In the dashboard open **D1** → `worfy-insights` → **Console**, paste that line, press **Execute**. You see: one row was changed.
3. Go back to Terminal and press Enter. You see: `The server took the error.` Enter too early, before step 2: no issue comes, so run the test again.
4. Wait 10 to 20 minutes and open the private repository → **Issues**. You see: one issue `[main-uncaught] a test error sent by hand` with the labels `bug` and `from-worfy`, and in it **FACTS** with
   `1 install` and **EXAMPLE** with the time of the test.
5. Paste the last line that Terminal shows into the same Console, press **Execute**. You see: one row was changed. The test is in no number from now on.
6. Close or delete the issue.

With the search for causes switched on **HYPOTHESIS** says `not found`, or a cause with its quotes; before that it says `not looked for yet`. The error is invented, so `not found` is right. In
https://platform.claude.com/usage, workspace `worfy-insights`, you see one call.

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
- **HYPOTHESIS** is what a model found: it may be wrong, but each line it quotes stands in the source or the log. `weak`: the smaller model found it. `not found`: a model looked. `not looked for yet`: none has.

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
3. Wait an hour, at most two: the server asks again once an hour. You see: `<address>/v1/health` says `ok`. An issue GitHub has refused several times for another reason may take up to a day more.
4. It still says `ok, issues wait`: the token may read and not write, or knows another repository. Look at steps 14 and 15 of the setup.

## The search for causes

The server can ask Claude for the cause of an error: it sends the files of worfy the error points at, which are public, and the cleaned lines of the log, and writes the answer into the issue. It is off until you switch it
on, and it is paid with your key: 1 to 20 cents for an error, at most 20 calls a day and 50 dollars a month. The subscription of nobody is used.

**Switch it on, once**

1. Open https://platform.claude.com/settings/workspaces and create a workspace, for example `worfy-insights`. You see: it in the list. What the server spends stands apart from everything else.
2. Open https://platform.claude.com/spending/spend-limits → **Workspace limits**, choose this workspace, enter 50 dollars a month. You see: the limit beside its name. The server counts by itself too; this limit holds when it is mistaken.
3. Open https://platform.claude.com/settings/keys and choose the workspace `worfy-insights`. You see: its name above an empty list.
4. Press **Create key** and enter a name. You see: a text that starts with `sk-ant-`. It is shown once.
5. Copy it. Never send it to anybody, not in a chat either.
6. Run `cf workers secrets update ANTHROPIC_API_KEY --worker worfy-insights --type secret_text` and paste the key when it asks. You see: `Updated`. In the first setup you put it into `.dev.vars` instead.
7. If the server has not got this version yet: steps 8, 9 and 18 of the setup, then `npm run deploy`. You see: the address at the end.
8. Paste this line into the Console of the database (D1 → `worfy-insights` → **Console**), press **Execute**: `UPDATE settings SET value = 'server' WHERE name = 'diagnosis'`. You see: one row was changed.
9. Do "A test error" again. You see: **HYPOTHESIS** in the issue, and one call in https://platform.claude.com/usage.

**What happens then.** A worfy that sends an error is asked for the lines of its log around it; they come with its next Report, a day later. Then the server asks Claude Sonnet, once for an error in a build. It found nothing and the error comes on
another day: it asks Claude Haiku, once, and marks the answer `weak`. A cause whose quotes stand nowhere is thrown away. Errors of the quarantine cost nothing.

**When the money is spent or the key is refused** the errors wait and the Reports are taken as before. `<address>/v1/health` says `ok, causes wait` when Anthropic refuses the key, the account has no money or a limit there is reached, as long as causes are looked for;
the server asks again after midnight UTC. After you have put it right, paste the line "Ask Anthropic again now" of the table below: the next run asks. At the 50 dollars of its own the server waits for the first of the next month.

**Switch it off:** the line "Look for no causes" of the table below. What waits is not asked about any more.

## Every week

1. Look at the numbers of the week: "The view in worfy" below. They are there on Monday, after 06:07 UTC.
2. Read each new issue with a cause and put a label on it. `cause-right`: it names both the place and what to change there. `cause-wrong`: anything less.
3. A fix is out: write `Fixed in` and `Tell users` into its issue, see "The issues".
4. A friend has installed worfy: ask for their **Installation ID** (Settings → Diagnostics) and mark it as known, "By hand, in the dashboard".
5. Open `<address>/v1/health`. `ok, issues wait` may mean that the token of GitHub has ended; it lasts a year, see "A new token".

**Six weeks after the first build with an address**, two lines of the table "By hand, in the dashboard" answer whether the search for causes stays. Of the first 15 causes 8 or more are right: it stays. 5 to 7: you decide.
Fewer than 5: paste "No computer looks for causes itself any more". The rest stays as it is. Fewer than 15 causes by then: no share is counted, go on until there are 15.
The other signs that it works: 80 % of the known installations sent a Report in the week, no cause with an invented quote, and 5 errors fixed that nobody had written about.

## The numbers of a week

What breaks, what is used, how much code was merged, what the new features brought: the server adds it up for each week, from Monday to Sunday by UTC, of known installations only. It answers
to you alone, by a key you make up. worfy shows it in a view of its own, see "The view in worfy" below.

**The key, once**

1. Run `openssl rand -hex 32`. You see: 64 letters and digits. Less than 32 characters count as no key.
2. Put it into your password manager. Never send it to anybody, not in a chat either. Whoever has it reads the numbers, and can do nothing else with it.
3. Run `cf workers secrets update OWNER_KEY --worker worfy-insights --type secret_text` and paste the key when it asks. You see: `Updated`. In the first setup you put it into `.dev.vars` instead. A new key: these three steps again.

**Ask for the last week**

4. Run `read -rs OWNER_KEY`, paste the key, press Enter. You see: nothing, so that it stays on no screen and in no history.
5. Run `curl --silent --show-error --header "Authorization: Bearer $OWNER_KEY" <address>/v1/week`. You see: one line of JSON that starts with `{"week":"2027-W07"`. An empty answer: the key is wrong or not set.
   Another week: `<address>/v1/week?week=2027-W05`, with the address in quotes.
6. Run `unset OWNER_KEY`.

- **When it is counted.** On Monday at 06:07 UTC, and once more a week later: a computer that was off sends its Reports late. In between, and for the week that goes on, whenever you ask, every ten minutes at most.
- **`weeks`** has the weeks the schedule has counted. An empty week is there too, so one that is missing means: the schedule did not run. You can still ask for it, up to 12 weeks back.
- **What each number means** stands beside it in `src/shared/insights/week.ts`. A label `cause-right` or `cause-wrong` counts in the week the server reads it, at 03:20 UTC of the night after you put it on: one of a Sunday evening is in the next week. Both together say nothing.

### The view in worfy

The view is for you alone. That is why it is described here and not in `docs/features`: those pages are in every build, and the Assistant of everybody reads them. A test keeps it so (`test/contract/feature-pages-in-build.test.ts`).

1. In worfy open the Command palette and type `Show weekly analytics`, all of it: a part of the name finds nothing while there is no key. You see: Settings → Diagnostics with the field **Owner key**.
2. Paste the key, press **Save**. You see: `The key is kept`, and a button **Analytics** after the other views. "Not kept: …" names the reason.

- **Without a key** there is no button, no command but by its whole name, no field, and nothing the Assistant would name. A window on a Project of a Linked machine has no such view either.
- **The key** lies in `insights/week/key.json` of the data folder of this computer, for you alone (0600). No window, log, Report or call of the Assistant gets it back. **Remove** deletes the key, the view and every number that was read.
- **Six areas.** Week across the top, with a button for each of the last six weeks and a list of the older ones; Errors beside Promises; Usage beside Totals; and Details of the row you chose. ↑, ↓, Home and End go through the rows. In a view narrower than 640 pixels they stand one under another.
- **Usage** tells three things apart: used on two or more days, "Used on one day at most", and "Nobody used". A Feature this worfy does not know yet has the name the server gives it.
- **The text of an error** came from the computers of others and is shown as plain text. "Open issue #…" opens its issue in the browser. Without `GITHUB_REPO` the number stands alone.
- **When it reads.** Each time the view is shown, and with "Read again". It starts with the last week that has ended; a week you pressed stays until you press another one.
- **Without the server** it shows the numbers read last, with their date: the last answer about each week, 26 weeks at most, is in `insights/week/numbers.json`. A key the server refuses: "The key does not fit". A build without the address of a server says that it is not set up yet.

Its code: `src/main/insights/week/` (the key, the weeks on the disk, the one request), `src/shared/ipc/insights-week.ts` and `src/main/ipc/insights-week.ts` (the channels), `src/renderer/insights/week/` (the view and the field).

### Promise

An Epic that brings something new says what it is to change, and the numbers of two weeks say whether it did. Not for a repair or a change inside: only for what people are to use, or an error that is to end.

1. Write `Promise: <id>` into the head of the spec, with a short id, `worfy-jira` for example.
2. The pull request that puts the Feature into people's hands adds an entry to the list in `promises.json`. `released` is the day of that build, `build` its number. One of the two measures:

```json
{ "id": "worfy-jira", "measure": "feature", "feature": "jira", "target": 5, "released": "2027-01-11", "build": 3600 }
{ "id": "worfy-sleep", "measure": "error", "fingerprint": "a1b2c3d4e5f60718", "atMost": 2, "released": "2027-01-11", "build": 3600 }
```

`feature`: so many installations use it on two different days. Take a Feature of `FEATURE_IDS` in `src/shared/insights/schema.ts`; a new one is counted there first. `error`: it comes at most so often in that build or a newer one, on all together. For an error of the kind `main-thread` (worfy stood still) the day of the update counts whole, the hours before it too: be generous with `atMost`.
The 14 days start with the release, for each installation with its first Report of that build. Then the week says `KEEP` (kept), `REWORK` (half or more; an error up to twice as often) or `REMOVE`. With fewer
than 8 installations that sent a Report on 7 of their days it says `NOT ENOUGH DATA`, up to 28 days after the release. You decide; the server switches nothing off. It reads the file from `main` once a night,
so no deploy is needed. A file it cannot read changes nothing, and the week says why. No promise is made up for an Epic of the past.

## By hand, in the dashboard

D1 → `worfy-insights` → **Console**, paste, **Execute**.

| What | SQL |
|---|---|
| Who is waiting in the quarantine | `SELECT id, platform, created, last_seen, last_build FROM installs WHERE known = 0` |
| This installation is a friend's | `UPDATE installs SET known = 1 WHERE id = '…'` |
| Known installations, and how many of them sent a Report about one of the last 7 days | `SELECT count(*) AS known, count(week.install) AS sent, round(100.0 * count(week.install) / count(*)) AS percent FROM installs LEFT JOIN (SELECT DISTINCT install FROM code_days WHERE day >= date('now', '-7 days')) AS week ON week.install = installs.id WHERE known = 1` |
| The first 15 issues with a cause, and your marks | `SELECT number, label, template, coalesce(verdict, 'no mark yet') AS mark FROM issues JOIN groups USING (fingerprint) WHERE number IS NOT NULL AND (verdict IS NOT NULL OR EXISTS (SELECT 1 FROM diagnoses JOIN installs ON installs.id = install AND installs.known = 1 WHERE diagnoses.fingerprint = issues.fingerprint AND json ->> 'outcome' = 'cause')) ORDER BY issues.created, number LIMIT 15` |
| No computer looks for causes itself any more; the server's own search goes on | `UPDATE installs SET diagnosis = NULL WHERE diagnosis = 'local'` |
| Take the token of an installation away | `DELETE FROM installs WHERE id = '…'` |
| Remove what installations without a token left | `DELETE FROM reports WHERE install NOT IN (SELECT id FROM installs)` |
| The same for the other tables, one at a time: `diagnoses`, `group_days`, `usage_days`, `code_days` | `DELETE FROM diagnoses WHERE install NOT IN (SELECT id FROM installs)` |
| Remove the errors no known installation has sent | `DELETE FROM groups WHERE known = 0 AND fingerprint NOT IN (SELECT fingerprint FROM group_days WHERE install IN (SELECT id FROM installs WHERE known = 1))` |
| Ask every worfy to send nothing until its next build | `UPDATE settings SET value = '1' WHERE name = 'stop'` |
| Stop asking that | `UPDATE settings SET value = '0' WHERE name = 'stop'` |
| Which errors wait for an issue or for new numbers | `SELECT groups.label, groups.template, issues.number FROM issue_jobs JOIN groups USING (fingerprint) LEFT JOIN issues USING (fingerprint)` |
| Since when does GitHub refuse the token | `SELECT value FROM settings WHERE name = 'github_failed'` |
| Let the server look for causes | `UPDATE settings SET value = 'server' WHERE name = 'diagnosis'` |
| Look for no causes | `UPDATE settings SET value = 'off' WHERE name = 'diagnosis'` |
| This is my own computer: its worfy looks for causes itself, with my Claude | `UPDATE installs SET known = 1, diagnosis = 'local' WHERE id = '…'` |
| My computer again as every other one | `UPDATE installs SET diagnosis = NULL WHERE id = '…'` |
| What the search for causes has cost, by month | `SELECT substr(day, 1, 7) AS month, model, count(*) AS calls, sum(microdollars) / 1000000.0 AS dollars FROM spend GROUP BY month, model` |
| What came of the calls | `SELECT day, result, count(*) AS calls FROM spend GROUP BY day, result ORDER BY day DESC` |
| Which errors wait for a cause, and until when at least: also for the new day after a refusal | `SELECT groups.label, groups.template, step, max(after, coalesce((SELECT value FROM settings WHERE name = 'diagnose_pause'), '')) AS after, tries FROM diagnose_jobs JOIN groups USING (fingerprint) WHERE step <> 'ended'` |
| Ask Anthropic again now: there is a new key or more money | `DELETE FROM settings WHERE name IN ('diagnose_pause', 'diagnose_failed')` |
| You deleted an issue, and the error may have a new one | `DELETE FROM issues WHERE number = '…'` |
| All issues are to start anew in another repository: do it before you set `GITHUB_REPO` | `DELETE FROM issues` |

A new installation starts in the quarantine (`known = 0`): its data is kept, and later parts of the server must not act on it. Taking the token away
leaves its Reports until their term, or until you remove them. A stranger's text in `groups` lasts until a known installation sends the same error: its Report
then puts its own text, builds and days there. An error removed by hand comes back with the next Report that has it.

## Requests

| Request | Body | Answer |
|---|---|---|
| `GET /v1/health` | | `ok`; `ok, issues wait` while GitHub refuses the token; `ok, causes wait` while the server looks for causes and Anthropic refuses the key or has no money; both together; 503 `the database does not answer` when it refuses to be read |
| `GET /v1/week`, `GET /v1/week?week=2027-W07` | nothing, with `Authorization: Bearer <OWNER_KEY>` | the numbers of the week, by default of the last one that has ended, and the name in `GITHUB_REPO`; 401 without the right key; 400 for a name that is no week; 404 for a week that has not begun, or that is older than 12 weeks and was never counted |
| `POST /v1/register` | `{ "v": 1, "platform": "darwin" }` | `{ "id", "token" }` |
| `POST /v1/report` | a Report, with `Authorization: Bearer <token>` | which errors are new, known or fixed, for which one to look for a cause, and whether to stop |
| `POST /v1/diagnosis` | a Diagnosis, with the same header | 204 |

Everything else is a 404 without a body. The bodies and answers are the schemas of `src/shared/insights/schema.ts` and `week.ts`; this folder has no copy of them.

- The order of the checks: path, size, token, limit of the day, schema, then that `install` in the body is the installation of the token. A registration has no
  token, and its limit comes after the schema.
- 413: the body is over 64 KB. 401: no token, or not one of ours. 429: over a limit. 400: `{ "field": "errors.0.template" }` names the place, never the value.
- A day by UTC: 50 requests and 1 MB of one installation, 20 new installations of everybody together. A request over the limit writes nothing.
- A Report is about a day at most 30 days ago and at most 1 ahead. The same Report again gets the same answer and is not counted again.
- Fixed are all errors this installation sent in the last 90 days and not only those of this Report, at most 50 groups in one answer.
- `diagnosis` of the answer is that of the installation (`installs.diagnosis`), and where that is empty the one in `settings`, now `off`. An installation with Codex alone gets `server` in place of `local`. Only when it is not `off` one known installation a day is asked to look for the
  cause of an error, and none when there is a Diagnosis of its build already.
- Cloudflare refuses some default `User-Agent` headers on `workers.dev` before the Worker runs (error 1010). A client names itself: `worfy/<version>`.

## What is kept, and for how long

| Tables | Days |
|---|---|
| `reports`, `diagnoses`, `diagnose_jobs` | 90 |
| `group_days`, `usage_days`, `code_days`, `spend` | 400 |
| `limits`, `diagnose_days` | 7 |
| `issue_jobs` | until GitHub has it, or until the night when no known installation has the error and it has no issue |
| `installs`, `groups`, `issues`, `settings`, `weeks` | until deleted by hand |

The cleaning runs every night at 03:17 UTC, and the reading of the issues comes right after it. `weeks` holds sums, texts of errors and no id of an installation. The token is kept as its SHA-256 only. The IP address of a sender is not kept: the Worker does not read it, and
`invocationLogs: false` in `cloudflare.config.ts` stops Cloudflare from logging the headers of requests, which it does by default. Leave that line in. The Worker logs
only a failure: the path and the kind of the error. For GitHub and Anthropic it logs the status of the answer. The token, the name of the repository and the two keys are secrets of the Worker: none is in the log, the
database or an answer, but for the name of the repository: `GET /v1/week` tells it to whoever has your `OWNER_KEY`, so that worfy can link the issues.

## Work on it

No account is needed.

```sh
npm ci
npm run check                                                              # the list of the files of worfy, types
cf d1 migrations apply 00000000-0000-4000-8000-000000000000 --local       # tables of the local database
env -u GITHUB_TOKEN -u GITHUB_REPO -u ANTHROPIC_API_KEY -u OWNER_KEY npm run dev   # http://localhost:5173
npm run dry-run                                                            # builds, sends nothing
```

The number is `DATABASE_ID` of `cloudflare.config.ts`; the local database lies in `.cloudflare/state`. Without a global `cf` write `npx cf`.
The tests run with those of the app, from the root of the repository, and need nothing from this folder's `node_modules`:
`pnpm test test/contract/insights-server.test.ts test/contract/insights-issues.test.ts test/contract/insights-diagnose.test.ts test/contract/insights-week.test.ts test/unit/insights-sources.test.ts test/unit/insights-week.test.ts`. They call the Worker over `test/d1.ts`, a small stand-in for D1 on
`node:sqlite` with the real migrations, `test/github.ts` and `test/anthropic.ts`, a small GitHub and a small Anthropic on this computer. Without the first three secrets `cf dev` asks neither of them; it takes them from
`.dev.vars`, and where that file is missing from your Terminal, hence the words before it.

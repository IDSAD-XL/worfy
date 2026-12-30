# Daily reports

Once a day worfy can tell its developer what went wrong in worfy itself on your computer, which of its features you used
and how much code was merged. The developer learns of an error without you writing about it, and of a feature nobody uses.
This page says what goes, what does not, how to look at it and how to turn it off. One such file, for one day, is called a
**Report**.

**worfy has no address to send to yet.** While a build has none, it counts nothing, makes no file and sends nothing, and
Settings → Diagnostics says so: "This worfy has no address to send reports to, so it counts and sends nothing." All below
is what a build with an address does.

New to the terms: start with [Concepts](concepts.md).

## Report

### Behaviour

#### What is sent

This is every field of a Report. The server refuses a Report with a field that is not in this list.

| Report | Example | Why |
|---|---|---|
| `v` | `1` | The version of this form |
| `id` | a random ID | The same Report sent twice is counted once |
| `install` | a random ID from the server | Tells one computer from two. It is made of nothing on your computer |
| `day` | `2026-12-28` | The day of the Report, by UTC |
| `app.build`, `app.version` | `3522`, `0.4.0+2f35685` | Which code had the error |
| `app.platform`, `app.osMajor`, `app.arch` | `darwin`, `26`, `arm64` | An error may come on one system only |
| `app.vendors` | `claude`, `codex` | Which of Claude Code and Codex are on the computer, without a version or an account |
| `errors[].fingerprint` | `48b7297a014ea7c2` | The same error has the same one on every computer |
| `errors[].rules` | `1` | Which set of rules made it |
| `errors[].kind` | `log` | A line of the log, an exception, an Autopilot stop, a process that ended, or a task that held the main thread |
| `errors[].label` | `update` | The part of worfy it came from |
| `errors[].template` | `build failed: package, exit <n>` | The text of the error, cleaned, without what differs from case to case |
| `errors[].functions` | `Runner.start` | Up to 5 functions of worfy in the stack |
| `errors[].count` | `3` | How often it came that day |
| `errors[].firstBuild`, `errors[].lastBuild` | `3519`, `3522` | Since when, and whether it is still there |
| `errors[].examples` | `[update] build failed: package, exit 1` | Up to 3 cases, cleaned, of at most 300 characters each |
| `errors[].context` | lines of worfy's own log | Up to 40 cleaned lines around the last case, only for an error the server asked about |
| `unlabelled` | `4` | How many lines of the log had no label of worfy. Another program may have written them, so only their number goes |
| `usage` | `session: 14`, `terminal: 1` | How often you used each feature of the next table |
| `code.added.code`, `code.added.tests`, `code.added.docs` | `410`, `220`, `35` | Lines of worfy's Sessions that were merged that day |
| `code.deleted.code`, `code.deleted.tests`, `code.deleted.docs` | `120`, `15`, `0` | The same for deleted lines |
| `code.branches`, `code.tickets` | `3`, `2` | From how many branches they came, and how many of these were of a Ticket. No name of either |

`usage` has a number for each of these features. What counts is a thing you began and worfy did: not a refusal, not an
error, and not what a window does by itself when it opens.

| Feature | What counts |
|---|---|
| `session` | A message to a Session |
| `autopilot` | A start of Autopilot |
| `schedules` | A Schedule made, accepted or run now |
| `assistant` | A message to the Assistant |
| `terminal`, `browser` | Whether you typed in a Terminal, and went to an address in a Browser: once a day |
| `terminal-ai` | A request to Terminal AI, and its Fix |
| `pr-review` | A review begun, once a day for each pull request, and a review sent |
| `pr-inbox` | Replies sent from the PR inbox |
| `stories` | A Code story made by the button, and a question about one |
| `epic-edit` | An Epic saved in the Epic overview |
| `acceptance` | An owner check, Pass or Fail |
| `jira` | Work started on an issue of Jira |
| `habits` | A Habit added or changed |
| `machines` | Whether any of these was done from a Linked machine: once a day |

A Report has the 50 most frequent errors of the day and is at most 64 KB. The request that carries it names the version of
worfy.

#### What is not sent

None of this is in a Report: your code, your chats and prompts, the answers of an agent, transcripts, files of a Project,
screenshots. To count the merged lines worfy reads the diff on your computer, and only the numbers go. Names of Projects,
repositories and branches, your user name, paths, addresses, emails, keys and tokens are taken out of the texts of errors
before the count is written to the disk.

| In worfy's log | In a Report |
|---|---|
| `could not read shop: ENOENT: no such file or directory, open '/Users/user/shop/HANDOFF.md'` | `could not read <project>: ENOENT: no such file or directory, open '<text>'` |

**The limit of it.** The cleaning takes out what it knows: the names worfy has read, and what looks like a path, an
address, a secret or a quoted text. An ordinary word of yours that worfy printed without quotes, and that is none of these
names, can pass. Only lines with a label of worfy are taken, but no cleaning can promise that this never happens. That is why
you can read [the very text that went](#look-at-it-and-turn-it-off).

#### When nothing is sent

- **While the build has no address**, as above.
- **Before you were told.** After the start a notice stands above the toasts, "worfy now reports its own errors", with what
  goes and what does not. Until you have seen it worfy counts nothing and does not even register at the server; what an earlier
  build had counted is deleted. You have seen it once the text stood for 3 seconds in a window in front, or you pressed
  "Got it" or "Open Diagnostics". One window of several shows it, and when that one goes behind sooner, the next one in front.
  If the disk did not take that you were told, the notice comes back. [First run](onboarding.md) has the same text under its
  checks, and there the button is "Close". When a later build sends a new kind of data, the notice comes again first.
- **While the switch is off.**
- **From a build of a developer.** A dev run, a build with uncommitted changes and a build whose version names no commit take only
  an address of the same computer.
- **After the developer asked this build to stop.** It counts and sends nothing until the build has another number, and Settings
  says so.
- **While worfy quits.** What waits goes after the next start.

#### Look at it and turn it off

Settings → Diagnostics begins with three rows. The last two are there only in a build with an address.

- **Send daily reports** is the switch, on until you turn it off. Off, worfy stops counting, breaks off a request that is on
  its way, and deletes the count of the day, the list of merged pull requests, how often each error came and every Report that
  waits. Your refusal is kept beside the reports too, so it holds when `app-settings.json` is lost. Only you can turn the reports
  on again, with this switch: the Assistant cannot. Then worfy counts from that moment, nothing from before it.
- **Last report** says "Last sent" with a date, or "Nothing sent yet"; whether that one went without the texts of its errors; and
  the day of a Report the server refused since. "Show what was sent" opens the last Report with a line for each field. "Copy"
  there gives the very text the server took.
- **Installation ID**, with "Copy", is the random ID from the server. By it the developer finds your Reports when you ask.

#### How a Report goes

A Report is written when its day by UTC is over. One minute after the start, and then every hour, worfy sends what waits, the
oldest first. At most 30 files wait, none older than 14 days. With the first one worfy registers at the server and gets the
installation ID and a token. Just before a Report goes, its texts are cleaned once more, by the names worfy knows by then.

It may not be able to read all the names: one Project whose git answers with an error is enough. Then a Report with texts from
the log waits up to a day and goes without them: `<not cleaned>` in place of each template, no examples and no lines of the
log. The fingerprint, the label, the functions and the numbers still go. No text goes that was not cleaned by all the names.
`app.log` has the reason. A Report without such texts does not wait.

| The server's answer | What worfy does |
|---|---|
| Taken | Deletes the file and keeps the text that went, and the answer |
| No connection, an error of the server, no answer in 15 seconds, an answer worfy does not understand, a redirect | Tries again in an hour |
| The token is not known (401) | Registers again, once a day at most |
| The Report is refused (400, 413) | Deletes the file: a second try would not help. `app.log` and Settings say so |
| Too many requests (429) | Waits until the next day by UTC |

A field worfy does not know in an answer is passed over: a build stays with a newer server.

#### Where a cause is looked for

An error alone seldom says why it came, so a model may be asked. The answer is a guess with quotes, called a **Diagnosis**:
every line it quotes has to stand in the source of worfy or in the lines of the log, else it counts as "not found".
Both ways are off until the developer switches them on.

| | On the server | On the computer itself |
|---|---|---|
| For whom | Every computer the developer knows, also one with Codex alone | One installation the developer names, meant for their own computer. Never one with Codex alone |
| Who pays | The developer's key at Anthropic. Nobody's Claude subscription is used | The Claude plan of the first account there |
| What the model gets | The error with its cleaned lines, as the Report brought them, and up to 5 files of worfy, which are public | The error, up to 200 lines of worfy's log around it, cleaned twice, the tasks that held the main thread that day, the versions, and the public source of worfy at this build |
| How often | At most 20 calls a day and 50 dollars a month, for all computers together | At most 3 calls in 24 hours, over a restart too |
| Which model | Claude Sonnet, once for an error in a build. It found nothing and the error comes on another day: Claude Haiku, once, and its answer is marked as weak | The same, when the error comes again |

So on the server's way your cleaned lines of the log also go to **Anthropic**, the maker of Claude. The notice says so, and so
does Settings → Diagnostics.

**The search on the computer itself** never starts without the server's word for that installation, and without it worfy makes no
call, downloads nothing and keeps no file for it. With the first such word the notice comes once more, with a paragraph about the
search, and the search begins after it; the Reports go on meanwhile.

- It never asks while more than 80 % of the 5-hour limit is used or a limit warns (the week of a model it does not ask this time does not count), while Autopilot runs in any Project, or while
  more than one Session works. Then it tries after 30 minutes, and after that on the next day by UTC. An error that waited three
  days is dropped, and all of them are when nobody is signed in to Claude Code.
- It asks only about errors that came in this build, for the source is of this build. An Update forgets the errors that waited.
- The model reads two folders and nothing else: the error with its lines of the log, and `src/`, `harness/` and `docs/features/`
  of worfy. These come from the clone of the [Update](updates.md), which is only read, or else from GitHub, at most 400 MB in 10
  minutes. When they do not come, `app.log` says why, and worfy asks for them again on the next day.
- A call has 5 minutes and 40 reads, no shell, no network, no MCP server, none of your settings and hooks, and leaves no transcript.
  The question who is signed in, right before it, starts Claude Code in the same way.
- The switch turned off, a server that asks no more and a build that is asked to stop end a call at once and delete all that was
  kept for it but the times of the calls. The quit ends a call too, and the next start asks again.

The answer goes to the developer as a Report does, and "Show what was sent" has the last one above the Report. One the server
does not take now holds no Report back. Its fields:

| Diagnosis | Example | Why |
|---|---|---|
| `v`, `id`, `install` | as in a Report | As in a Report |
| `fingerprint`, `build` | `48b7297a014ea7c2`, `3522` | Which error, in which build |
| `model` | `claude-sonnet-5-6` | Which model answered |
| `outcome` | `cause` or `not-found` | Whether it found something |
| `cause` | one or two sentences | What goes wrong and when, cleaned, at most 600 characters |
| `source[].file`, `source[].line`, `source[].quote` | a file of worfy, a line of it and its text | Up to 3 places in the public source that show it |
| `log` | lines of worfy's own log | Up to 3 cleaned lines that support it |
| `tokens`, `ms` | `41200`, `27000` | What the answer took |
| `weak` | `true` | The smaller model answered |

#### What the server keeps, and how to delete it

| What | How long |
|---|---|
| Each Report and each Diagnosis | 90 days |
| The sums of a day for each computer: how often each error and each feature came, how many lines were merged | 400 days |
| The random ID of a computer, its system, the days it first and last came, its last build | Until the developer deletes it |
| The cleaned text of each error and its issue, and the sums of a week over all computers, without an installation ID | Until the developer deletes it |

The server does not read or keep your IP address. It takes at most 50 requests and 1 MB a day from one computer.

An error that comes again becomes an issue in a private repository of the developer at GitHub: with the numbers, the cleaned
text, the functions of worfy, one example and the cause, if there is one, and without an installation ID. That happens only for
computers the developer marked as known, at once for an uncaught exception of the main process, else when two computers had the
error or one had it on two days. The server makes at most 5 issues a day.

The switch deletes what waits on your computer. What was sent before goes after its days, or sooner when you ask the developer:
send them your Installation ID.

#### "Fixed: …" after an Update

When the developer fixes an error you had, a toast says it: "Fixed: Autopilot no longer stops after sleep. You hit this 3
times." (one time: "You hit this once."). It has the button "Got it" and comes after the restart into a build with the fix, under "worfy updated to …", or, when
the server's answer comes later, right after it. It does not come:

- for an error this computer never had, and for one that came again in the build with the fix or a later one;
- for a fix the developer wrote no line about;
- while the last restart ended with a roll back or an Update that failed: then it waits for the next Update;
- in a build without a number.

One toast has at most three lines, the most frequent errors first; the fixes beyond those are never shown. It stays until you
close it, and one window of several shows it. A fix counts as shown once the toast stood for 3 seconds in a window in front,
or you closed it: a window closed sooner loses nothing. How often an error came is counted on your computer when a day closes,
and this count is never sent. An error is dropped from it 90 days after its last case, and it holds 500 at most.

#### Files on this computer

All of it is in the [data folder](storage-and-diagnostics.md#data-folder). worfy never sends `diagnostics/app.log`,
[its own log](storage-and-diagnostics.md#worfys-own-log); "Open log folder" shows it, and names and paths are not hidden there.
The folder `insights/` is there only when a build with an address ran. Nobody but you may read its files (mode 0600, not on
Windows):

| File | What it holds |
|---|---|
| `day.json` | The count of today, cleaned. One that cannot be read is set aside, and the count begins anew |
| `merged.json` | The merged pull requests that were counted |
| `outbox/<day>-<id>.json` | A Report that waits |
| `sent/last.json` | The last Report that went, as the server took it |
| `answers.json` | The server's last answer |
| `install.json`, `sending.json` | The installation ID with its token; when to register or send again |
| `notice.json` | What you were told of, and whether you turned the reports off |
| `fixed.json` | How often each error came here, for the toast about the fixed ones |
| `diagnose.json`, `lines.jsonl`, `lines.jsonl.1`, `outbox/<day>-<id>.diagnosis.json`, `sent/diagnosis.json`, `source/<commit>/`, `run/packet/` | Only where the server asks for the search on the computer itself: what it asked, the last cleaned lines, an answer that waits and the last one that went, the source of worfy, what the model reads during a call |

#### On a Linked machine

Each Machine counts its own errors and sends its own Report. The notice and the switch are about the screen's own Machine, also
in a window that shows a Project of a Linked machine.

### How it works

The way of one Report:

1. **Count.** Each record of `app.log` with a label, each Autopilot stop that is an error, each process that ended by itself and
   each task that held the main thread 10 times a day or once for more than 2 seconds is one case. An Autopilot stop by you, by
   the Limits or because the Tickets are done is none. At most 100 different texts of one label are counted in a minute.
2. **Clean.** [Masking](masking.md) looks at the text with every category. Then worfy hides the names of Projects, repositories,
   branches and Epics, your user name and the name in git, the names of this computer and the Linked machines, your own words of
   Masking, every path but the places in worfy's own code, every URL, host, email and long id, the name of a claude.ai connector but
   for its kind (`jira`, `slack`, `other`), quoted texts, words in another script than Latin and the names of documents. A name
   read once is hidden until worfy quits, also when the Project is taken off the list. A text that could not be cleaned is left
   out, and so are the lines of a time when git did not name the branches. The lines around an error are kept, cleaned, as they
   are written: worfy never reads `app.log` for them.
3. **Recognize.** The fingerprint is a hash of what is the same everywhere: the reason, the functions of worfy in the stack, or
   the text without what differs. So the server counts one error on two computers without knowing whose they are.
4. **Close the day.** The merged lines are added, the schema checks every field, and the file waits in `outbox/`.
5. **Send**, and hear what is known, new or fixed.

**Cleaned before the disk, not before the sending.** What lies on the disk is what will go, or what will go with fewer words
hidden, so you can read it ([ADR-0130](../adr/0130-first-data-that-leaves-the-machine.md)). In doubt more is hidden: a poorer
text is the better mistake.

**The merged lines.** Once a day worfy looks at the merged pull requests it already knows from GitHub; it asks GitHub nothing
more and fetches nothing.

- One counts when a Session that worfy ran on this computer in the last 35 days, or a Subagent of it, worked on its branch or its
  Ticket, and it went into a branch where work is gathered: the main branch, any of `main`, `master`, `trunk`, `develop`,
  `development` and `dev`, or a release branch as `release/2.1` that is no Ticket's. A pull request from such a branch does not
  count, so what goes through `develop` to `main` counts once. A branch merged into another branch of work counts with that one,
  and a fix merged into two such branches as it was counts once.
- Blank lines, lines longer than 1,000 characters, lock files, snapshots, generated and binary files do not count.
- A Claude Code Session counts for each of the last 100 branches it was on; Codex records none, so its Session counts for the
  branch its folder is on that day. After a rebase merge only the last commit is counted, for GitHub names no other.
- A pull request whose commit is not on this computer yet waits up to seven days, and at most 20 of one Project count in a day.
  The day waits five minutes for GitHub's first answer; the lines of a Project GitHub was not asked about by then go into the
  next day.

**The server decides who looks for a cause**, in its answer to a Report, so a change needs no new build. Why the causes of
other people's errors are looked for on the server, and never on their subscription:
[ADR-0132](../adr/0132-where-the-diagnosis-runs.md).

**What the developer sees** are the issues and sums over a week of all known computers: how many sent a Report, which errors
came, which features were used on two or more days, how many lines were merged, and whether a new feature is used as much as
was hoped. No Report and no installation ID is in these sums, and the server switches nothing off by them.

### Implementation

| Module | What it does |
|---|---|
| `src/shared/insights/schema.ts` | The form of a Report, a Diagnosis and the server's answer: one for worfy and the server. |
| `src/shared/insights/notice.ts` | The words of the notice: each field belongs to a group, each group has a phrase. |
| `src/shared/insights/fingerprint.ts` | How an error is recognized. |
| `src/shared/insights/quotes.ts` | Whether each quote of a cause stands where the model says. |
| `src/main/insights/index.ts` | `startInsights`: the count and the sending over the running app. |
| `src/main/insights/service.ts` | Whether worfy counts and sends: the address, the notice, the switch and the answer of the server; the hourly try. |
| `src/main/insights/address.ts` | The address, and which address which build takes. |
| `src/main/insights/collect.ts`, `src/main/insights/outbox.ts` | The count of the day and its end; the files, their size, number and age. |
| `src/main/insights/clean.ts`, `src/main/insights/names.ts`, `src/main/insights/worfy-words.ts` | What is taken out of a text, where the names come from, and the words that are worfy's own. |
| `src/main/insights/usage/count.ts` | Which calls of a window are the use of a feature. |
| `src/main/insights/usage/merged.ts`, `src/main/insights/usage/kinds.ts`, `src/main/insights/usage/sessions.ts`, `src/main/insights/usage/app-merged.ts` | The merged lines: which pull requests, which lines, whose branches, and where the app has them from. |
| `src/main/insights/send.ts` | The requests to the server and what each answer means. |
| `src/main/insights/fixed/store.ts`, `src/main/insights/fixed/pick.ts` | How often each error came on this computer, and which fixed ones the toast names. |
| `src/main/insights/diagnose/schedule.ts`, `src/main/insights/diagnose/app-causes.ts` | The search on this computer: when a model is asked and what stands against it; the same over the running app. |
| `src/main/insights/diagnose/packet.ts`, `src/main/insights/diagnose/source.ts` | What the model reads: the cleaned lines and the folder of a call; the source of this build. |
| `src/main/insights/diagnose/prompt.ts`, `src/main/insights/diagnose/run.ts`, `src/main/insights/diagnose/cause.ts` | The question, the call and what of its answer is kept; the words of the cause as they may leave the computer. |
| `src/shared/ipc/insights.ts`, `src/main/ipc/insights.ts` | The `insights` channels, all `local`, and which window shows the notice. |
| `src/renderer/insights/` | The notice, its text in First run, and the rows of Settings → Diagnostics. |
| `insights-server/src/index.ts`, `insights-server/src/store.ts` | The server, a Cloudflare Worker with a database: the checks of a request, and what is stored and deleted. It is not in the app. |
| `insights-server/src/queue.ts`, `insights-server/src/issues.ts`, `insights-server/src/github.ts` | The issues of the errors that come again: one job in ten minutes, the text of an issue, the requests to GitHub. |
| `insights-server/src/diagnose.ts`, `insights-server/src/anthropic.ts`, `insights-server/src/spend.ts` | The search on the server: one error in a run, the question and its answer, the prices and limits. |
| `insights-server/src/sources.ts`, `insights-server/scripts/source-index.mjs` | Which files of worfy an error points at and what of them the model gets; the index they are found by. |
| `insights-server/src/digest.ts`, `insights-server/src/promises.ts`, `src/shared/insights/week.ts` | The sums of a week, what a new feature was to change, and the form of the answer. |

The address is a constant of `src/main/insights/address.ts`, empty now. The variable `WORFY_INSIGHTS_URL`, in the environment
worfy starts from or in your login shell, sets one while it is empty: `https:`, or `http:` for the same computer. How the server
is set up is in [its README](../../insights-server/README.md).

#### Tests

- `test/unit/insights-page.test.ts`: this page names every field of the schema and every feature that is counted, and no other.
- `test/unit/insights-schema.test.ts`: a field that is not in the schema is refused, and so is one past its limit.
- `test/unit/insights-clean.test.ts`, `test/unit/insights-collect.test.ts`: nothing of an invented person is left in a text or in
  the bytes of a file; the count over a restart and the end of a day; what could not be cleaned.
- `test/unit/insights-fingerprint.test.ts`: one error on several computers, under names that are words of worfy's own, and in two builds.
- `test/unit/insights-start.test.ts`: without an address no file and no subscription; the names read from real repositories.
- `test/unit/insights-count.test.ts`, `test/contract/insights-window.test.tsx`: what counts as the use of a feature, and that the
  start of a whole window counts as none.
- `test/unit/insights-merged.test.ts`, `test/contract/insights-merged-git.test.ts`: each merged pull request once and on its day; the
  lines after a squash, a merge commit and a rebase in a real repository.
- `test/contract/insights-send.test.ts`: the client over the server in one process: nothing before the person was told or while the
  switch is off, each answer of the server, the token in no file but its own, a switch turned off during a request.
- `test/contract/insights-notice.test.tsx`, `test/unit/daily-reports.test.tsx`: the notice in several windows and in First run; the
  rows of Settings → Diagnostics.
- `test/unit/insights-fixed.test.ts`, `test/contract/insights-fixed.test.tsx`: which fixed errors the toast names, and when it comes.
- `test/contract/insights-server.test.ts`: what the server takes, refuses, stores and deletes, over a stand-in for its database.
- `test/contract/insights-issues.test.ts`: when an issue is made and that it is made once, foreign text in it, the way of a fix back.
- `test/contract/insights-diagnose.test.ts`, `test/unit/insights-sources.test.ts`, `test/unit/insights-quotes.test.ts`: the search on
  the server: which errors and how often, the limits of money, orders in a line of the log; the files of an error; quotes that stand
  and that do not.
- `test/unit/insights-causes.test.ts`, `test/unit/insights-causes-app.test.ts`, `test/contract/insights-causes-service.test.ts`,
  `test/contract/insights-causes-claude.test.ts`, `test/contract/insights-causes-source.test.ts`: the search on this computer: when a
  model is asked and what it reads, the person who is told first, the switch in the middle of a call, no hook and no MCP server of the
  person, the source from a clone that stays as it is.

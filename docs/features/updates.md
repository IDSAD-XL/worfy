# Updates

One Feature. **Update** replaces the Stable copy with a new build of `main`, together with its Harness. An **Available
update** is a commit of `main` that is newer than the Stable copy that runs, has a green CI and changes the app or the
Harness. Terms are explained in [Concepts](concepts.md).

## Update

### Behaviour

**Where Update is on.** Only in the Stable copy: the packaged app that runs from the place `pnpm install:stable`
installs to, `~/Applications/worfy-stable.app` on macOS and `%LOCALAPPDATA%\worfy-stable` on Windows. A development
build, the copy of the installer and a packaged build anywhere else neither check for an Update nor show anything of
it. So worfy never replaces a Stable copy other than the one that runs. The second worfy a check opens
([Acceptance](acceptance.md#a-sitting), The check window) has Update off too, though it runs from the same place.

**The check.** Ten seconds after the start and then once an hour, worfy asks GitHub about the head of `main` of the
public repository `IDSAD-XL/worfy`, without sign-in. The head is an Available update when all of these hold:

- it is not the commit the copy runs;
- its `ci-ok` check from the push succeeded. Pending, failed or missing means no Available update until the next check;
- GitHub's comparison says it is ahead of the commit the copy runs. A copy built from a branch GitHub does not have gets
  no Update;
- the commits between the two change at least one path outside `docs/`, `.scratch/`, `test/`, `.github/`,
  `insights-server/`, `push-server/` (the two run at Cloudflare, not in the app), `mobile/` (the app on the iPhone) and the Markdown files of the repository root. A list of 300 files, where GitHub cuts it, counts as a change.

Texts name a version by its build number, as the version chip does: `<major>.<minor>.<N>`, where N counts the commits from the
start of the history to that commit ([Settings → General → Version](app-shell.md#settings)). The number of the new
version is the number of the copy that runs plus `ahead_by` of GitHub's comparison. The previous copy of a roll back
keeps the number of the copy that ran when the restart replaced it (`restart.json`). Where a number is not known (the
copy that runs has none, GitHub gives no `ahead_by`, a previous copy kept before numbers existed), the text names
`<version of package.json on that commit>+<short SHA>`, the form of the app's build version. Only the head of `main` is a candidate: there are no update channels and no Update to another commit. No
network, a refusal or a failure of GitHub, or a request over 15 seconds skips the check: one line goes to the log of the
main process. A scheduled check shows nothing on the screen; one that "Check now" ran shows its reason in Settings.
Without sign-in GitHub allows 60 requests an hour from one address, and a check spends one to four.

**Where it shows.**

| Place | What |
|---|---|
| Version chip | The app version at the right end of the footer ([App shell](app-shell.md#footer)) gets an amber dot, unless the Harness needs the user and the dot is red ([Harness](harness.md)); a quiet Available update gives no dot. The chip's tooltip starts with its name, `worfy v<version> — <what the dot is for>`, then says "worfy <version> is available", "Building worfy <version>…", "worfy <version> is ready — restart to update" or "The update to <version> failed — see Settings → Health"; when the chip shows a number, the last line of the tooltip is the build version of this copy with its commit. A press on the chip opens its popover. Its first row is the version with the state of the Update ("update <version> available", "building <version>…", "update <version> ready", "the update to <version> failed — see Settings → Health") and its buttons: "Update worfy" (once built, "Restart now", or while something works "Restart when idle" and "Restart now"; during a build, an inactive "Building worfy <version>…") and "What's new". A press on an action closes the popover; Esc or a press outside closes it too. While an Update is under way the chip says so without a hover (see "While it builds") |
| Toasts | See the next table |
| Settings → General | The block of four rows "Updates", "Update automatically", "Install updates at a Wave boundary" and "Roll back to previous version" |
| Settings → Health | The row "worfy version" of the group "worfy": "<version>, up to date", "<version> available", "update failed" with "Show log", or "<tool> not found". Its failures do not open First run by themselves |
| Command palette | "Update worfy" in the group Action, with the detail "worfy <version> available", "ready — restart", "ready — restart when idle" (while something works) or "check for a new version". While something works, "Restart now" with the detail "restart into worfy <version>" stands next to it |

The dot and the Health row stay until the Update is installed. The toasts:

| Text | Buttons | When |
|---|---|---|
| "New worfy <version> available" | Update, Later | An Available update while "Update automatically" is off |
| "worfy <version> ready" | Restart now, Later; while something works Restart when idle, Restart now, Later | A build is ready. The buttons change in place when work starts or ends |
| "worfy restarts when no Session and no chat with the Assistant is working, no request waits for you, no Autopilot Wave, scheduled run, move of workflow files, read or install of the Harness is under way, no check window is open, every Canvas is saved and GitHub answers" | None | After the button "Restart when idle" of the toast "ready", when worfy starts to wait |
| "Update failed" | Show log | A build failed; when git, node or pnpm is missing: "Update failed: git, node and pnpm are needed, and <tool> was not found". Once per failed build: a restart that finds the same failed build tells nothing. When worfy itself has the reason, for example a full disk, the text is "Update failed: <reason>"; a build that could not begin has no log and no button |
| "The update did not start: <reason>" | Show log, when a build left a log | "Update worfy" was refused: there is no new version to build, or this update is being built already |
| "Harness out of date: <from> → <to>" | Update, Later | The installed Harness is behind this copy's |
| "worfy updated to <version>. The new Harness applies from the next Session." | None | The first start after a restart into an Update |
| "Fixed: <text>. You hit this <N> times.", up to three such lines | Got it | Under "worfy updated to …", when this build fixes errors you had. Only while worfy sends its daily Reports: see [Daily reports](insights.md#fixed--after-an-update) |
| "worfy is back to <version>. Automatic updates wait for the next commit on main." | None | The first start after a roll back |
| "worfy was not updated to <version>: <reason>", or "rolled back" in place of "updated" | None | The restart or the roll back did not happen, or the new copy does not run after it |
| "The Harness was not updated" | Open Health | The Harness of the new copy did not install |
| "worfy <version> did not restart: the Wave did not end within 3 h" | Restart now, Later | "Install updates at a Wave boundary" waited 3 hours for nothing to work; worfy does not restart by itself after that. Once per build |
| "worfy did not restart: <reason>" | None | worfy gave up a restart it was to make by itself: "Restart when idle" met a refusal that does not pass by itself, or a Wave ended and the restart could not be made within the 3 hours, also when only a Canvas that is not saved held it. It goes with the next restart asked for, by a press or by the wait for a Wave boundary, and a closed one does not come back when the window loads again |
| The reason of a refusal | None | "Restart now" or "Restart when idle" of a toast, the version popover or "What's new" was refused. Settings shows the reason under the line |

"Later", or any other way of closing a toast, keeps it closed until the next start; the toast "available" comes once per
window load, whatever the commit. A new state (another build, a new failure, another Harness version) is offered again.
The result of a restart is told once, not at every start.

**Settings → General → Updates.** The row "Updates" says "worfy <version>. Last checked <time>.", "worfy <version> is
available.", "Building worfy <version>…" or "worfy <version> is ready.". Its buttons are "Check now" and "Update worfy",
or, for a built Update, "Restart now", and while something works "Restart when idle" next to it. While it builds, the line adds the step and the time since
the build began, for example "Building worfy <version>… 2/3 Installing dependencies · 3:12", and "Show log" opens the log
of the build so far. A check that "Check now" ran and that was skipped shows
its reason under the line. While "Restart when idle" waits, the row shows "worfy restarts when no Session and no
chat with the Assistant is working, no request waits for you, no Autopilot Wave, scheduled run, move of workflow files, read or install of the Harness is under way, no check window is open, every Canvas is saved and GitHub answers" under its line, and its button "Restart when idle" is inactive; "Restart now" stays active. The row "Update automatically"
holds the switch, and "Roll back to previous version" the button "Roll back" (see below). Where Update is off, the block
is not there.

**Update automatically.** The switch is on by default: "Build new versions of worfy in the background. worfy restarts
only when you say so." On, worfy builds an Available update by itself once `main` has been quiet for 20 minutes: right
after the check that found it when the head's commit is that old, else at the moment it is. Then worfy checks once
more and builds the head it finds; a newer commit found then waits its own 20 minutes, so a series of merges is built
once, after the last of them. The head's commit time comes with GitHub's answer about `main`; when the answer has
none, the head is built at once. "Update worfy" never waits. The toast
"available" does not come then: the chip shows the build, and the toast "ready" comes at its end. Off, nothing is built
until the user presses "Update worfy" in the version popover, Settings or the Command palette, or "Update" in the toast. In
both cases a build never restarts worfy by itself, unless "Install updates at a Wave boundary" is on.

**Install updates at a Wave boundary.** A second switch in Settings → General → Updates, off by default: "When an
update is built, the Orchestrator finishes its Wave and starts no new one; worfy then restarts by itself once nothing
works, and the Orchestrator continues its Epic. Waits 3 h at most." Turning it on is the consent to a restart without a
press. On, once a build is ready worfy sends the Orchestrator of each Project with an Epic in work one message, "Update
<version> is ready: finish this Wave, start no new one", once per Update. The Epic in work is the one with the most
Tickets in work; a Project without one gets no message. An Orchestrator that is not open, or that an Autopilot run
holds, gets none either: an Autopilot run goes through a restart its own way (see [Autopilot
faults](autopilot-faults.md)). Then worfy waits as "Restart when idle" does: while the Wave is in work something works,
and nothing restarts. The Harness's orchestrator rules say what the Orchestrator does after the message: it starts no
new implementer and no new Wave, takes the Wave in work to merge and its report, saves `wave-brief` and ends its turn.
Once all is quiet worfy restarts into the Update. When nothing has been quiet for 3 hours after the message, worfy
stops waiting and shows the toast "worfy <version> did not restart: the Wave did not end within 3 h". After that it does not restart by
itself. A Wave that ended is not blamed: when all was quiet and the restart was refused for the moment (GitHub did not answer), worfy
tries again as "Restart when idle" does, and the end of the 3 hours shows "worfy did not restart: <reason>" instead. When that pause is over and
something works again, it is the work that holds the restart, and the end names the Wave. A worfy that starts again before the restart (a crash, a quit) with the same build ready waits for the rest of
the 3 hours, without a second message. When the install of that build failed (the swap was refused and the old copy
started again, with the toast "worfy was not updated to <version>: <reason>"), the wait ends at once: worfy does not
try again by itself, and the Orchestrators told go on with their Epics, as below. Turning the switch off ends the wait, and the Orchestrators told go on in the same way: turned on again, it begins anew. That, the build going (installed, set aside or replaced by a newer one) and the
end of the 3 hours drop only the "Restart when idle" the wait itself asked for. A "Restart when idle" the owner pressed,
before the build was ready or during the wait, stays and restarts at the next quiet. "Restart now" pressed during the
wait restarts as always, and counts as the restart at a Wave boundary: the Orchestrators told get their continue after
it. When it is refused, the wait asks for its restart again, unless all is quiet and the reason does not pass by itself: that one was just told, and the end of the 3
hours tells it again. The cancel of the owner is final: nothing asks again, and the end of the 3
hours says "worfy did not restart: "Restart when idle" was cancelled", unless the Wave still runs then. When the next Update
becomes ready before the restart and before the end of the 3 hours, the wait begins anew for that one, with 3 hours of its own, and the Projects told for the one before
get their continue after its restart too, though their Waves have ended. A restart after the end of the wait is an ordinary one.

After the restart at a Wave boundary the Orchestrator of each Project told gets "worfy updated to <version>; continue
<epic>.", with the text `wave-brief <epic>` of the Harness printed in the Project (its gh asks as the GitHub account of the Project's
Profile; when that account cannot be read or gh has no login for it, as gh's own account), and the `notice` line "worfy: updated
to <version> at 14:05 (Wave boundary), sent "continue <epic>"" in its Session view. It gets this even when it was idle
before the restart. One that "Restart now" cut off in a turn gets it behind the message about that turn, and not at all when that turn
does not go on (see [Sessions](sessions.md)). When the install failed, the message says "worfy was not updated to <version>;
continue <epic>." and that worfy does not try this Update again by itself, and the line says "worfy: not updated to <version> at
14:05 (Wave boundary), sent "continue <epic>""; the rest is the same. The time in both lines is by the clock of the computer that shows
the chat. The message "Update <version> is ready" that still waited in the queue of an
Orchestrator when worfy went down is dropped at the start after, unless worfy still waits to restart into that Update; the
other messages of the queue stay. An Orchestrator that does not open keeps its message for the next start.

The restart may also not come at all. Then each Orchestrator told gets the same "worfy was not updated to <version>; continue
<epic>." once, at once or at the next start of worfy, and the wait is over. Only within 3 hours of the message "Update
<version> is ready": later nothing is sent, at the next start of worfy neither, as worfy may have been closed for days meanwhile. A message
the pause of a Project holds by then waits on for the lift. This happens when:

- a newer build took the place of the one they were told of, and failed. While the newer build runs nothing is
  sent, and once it is ready the wait begins anew for it, as above;
- the build was set aside right before its install, as it was not ahead of the copy that runs. When it is that copy,
  installed by hand, the message is "worfy updated to <version>; continue <epic>.";
- the switch was turned off. Once worfy quits for a restart, the switch changes nothing for the Orchestrators told: the start after
  tells them whether the Update was installed.

In a paused Project the message waits for the lift as well. When the next Update is ready before the lift, the message is
not sent: the Project joins the wait for that Update, and its Orchestrator goes on after that restart. When worfy starts in the old copy and the restart
left no result (the power went, or worfy was opened by hand too early), the wait is over too, with the toast "worfy was not updated to
<version>: <reason>".

After the continue the Orchestrator goes on by "How to resume a wave" of the skill `epic-wave` and takes the next Wave. The rules of
continuity hold: a restart asked more than an hour before the start continues nothing, and at most two such
continuations come within the hour (see [Sessions](sessions.md)). In a [paused
Project](projects.md#the-pause-of-a-project) the continue waits for the lift, however long the pause lasts; once the user
works in that Orchestrator meanwhile, or lets its held queue go with "Send queued", it is not sent at all. The continue never
stands in the queue: it goes when the agent gets it at once, so after the turn that runs, and once an agent that starts again is
up. The line "sent "continue <epic>"" appears only then. When the agent dies in that turn, the continue goes to its next process.

The user comes before the Epic, and the chat says so once for each continue:

- A new message of the user that still waits in the queue holds the continue back, after the lift too. Once it goes, the
  continue is not sent; once the user takes it out of the queue, the continue goes.
- Interrupt in the turn the continue waits for holds it back in the same way, until the next message of the user, or
  "Send queued", takes its place.
- A message sent at once, also while worfy still gets the `wave-brief`, takes the place of the continue. The chat then says that
  it was not sent, and that "continue <epic>" written by hand goes on with the Epic.

What held the continue holds that of a later Update too. A message that stood in the held queue before the continue came to
wait, an Interrupt from before it, and the word of an earlier Update do not hold it. When worfy goes down while the user holds
the continue, the next start gives their message back and sends no continue, also when they then take the message out; the chat
says that the Epic does not go on by itself. In a paused Project the chat says so at the lift; but when the
user went on there and a later Update then lets the Wave go, that continue goes at the lift, or waits by the rules above while the user holds it too. When one more
Update is ready before the lift and that Wave waits for its restart, the chat says nothing at the lift: the restart into that Update brings the continue. After the 3 hours of that wait nothing brings
it, and the chat says at the lift that the Epic does not go on by itself.

What worfy sends there by itself does not take the place of the continue: the message about the turn cut off, the queue behind it, the
"continue" of Auto-continue, and the request to save `docs/product` or the edits of the Epic overview.
So a pause pressed again right after them only holds the continue until the next lift, and when worfy goes down before the
continue went, the next start sends it, once. The word of a newer Update, "Update <version> is ready", does take its place: the
restart into that Update brings the continue.

**The build.** worfy builds in its own clone in its data folder (see [Storage and
diagnostics](storage-and-diagnostics.md)): `~/Library/Application Support/worfy/update/repo` on macOS,
`%APPDATA%\worfy\update\repo` on Windows. The clone is made once with `git clone` and fetched into after that. The build
is the one of `pnpm install:stable`: `pnpm install --frozen-lockfile`, then `pnpm package`. The install also gets
`--config.confirmModulesPurge=false`, so a pnpm that has to make `node_modules` anew (another store, a new layout) does so instead of
failing for want of a terminal to ask in. Between the two worfy checks
that the Electron `pnpm package` packs is in `node_modules/electron/dist`. When its download after an earlier install did
not finish, `pnpm install` does not run it again, so the build runs `node node_modules/electron/install.js` as a step of
its own and checks again. Still no Electron, or no `node_modules/electron` at all, fails the build before `pnpm package`.
`pnpm install` is skipped when `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc` and
`scripts/postinstall.mjs` of the commit are byte for byte those of the last build that ended ready, and
`node_modules` is in the clone; `build.log` then says "pnpm install skipped". `git clean -fdx -e node_modules` still
runs before it. Every step of the build runs below normal priority: nice 10 on macOS and Linux, the class
`BELOW_NORMAL` on Windows; the processes a step starts get it too. A priority that cannot be lowered is a line in
`build.log`, and the build goes on.
The user's checkout and the folders of the Projects are never touched. The output goes to `build.log` next to the clone, a new one for each build. A build that failed also
leaves the last 20 lines of the failed step in [worfy's own log](storage-and-diagnostics.md#worfys-own-log).
One build runs at a time. With "Update automatically" on, a newer commit found during a build is built after it; with it
off, a newer commit waits for "Update worfy". Quitting worfy during a build stops it, and the commit counts as never
built, not as failed.

**After a build that was cut off** (worfy quit or fell over during a step) the next build repairs the
clone by itself. A killed git leaves lock files, with which every later git refuses to work: before its first git step the
build removes `index.lock`, `config.lock`, `HEAD.lock`, `shallow.lock`, the lock of `refs/remotes/origin/main` and that of the
reftable format from `.git` of the clone, with a line in `build.log` for each. It does so only when no step of an earlier
build is at work: the state names the process of the step that runs, and a step that worfy left behind is waited for up to 10 seconds. When it
goes on after that, nothing in the clone is changed and the build fails with "a build that worfy left behind is still at work (process
<pid>): try again once it has ended". A build that fails for another reason before that look, such as a full disk, leaves the record of the
step for the build after it. The first clone brings the tags of the repository, a later fetch none, and git starts no file watcher in the
clone (`core.fsmonitor`), whatever the config of the user's git asks for. A clone cut off before it had its `HEAD` and its remote is made again. A clone whose
files are damaged in another way, for example by a power loss, is not repaired: delete the folder `repo`, and the next build clones anew.

**While it builds.** Main writes the step the build runs into its state before each process it starts, and every
window hears each change; it never reads the log for that. The steps are "Fetching source" (`git clone` or `git
fetch`, then the checkout), "Installing dependencies" (`pnpm install`), "Downloading Electron" (only when its download
did not finish) and "Building app" (`pnpm package`). A build counts 3 steps, or 4 once "Downloading Electron" comes. The
version chip shows a turning ring in place of the dot, and "Updating · 2/3 Installing dependencies"; the ring stands still
when the system asks for reduced motion. The step is 28 characters wide at most and ends with an ellipsis, so a
build does not widen the footer; in a window 1100 px wide or less the chip shows the version alone during a build. Its tooltip is the whole step, then "Building worfy <version>… 3:12", the time since the
build began, counting each second while the pointer or the focus is on the chip. A press of "Update worfy" in the chip, Settings, the
Command palette or the toast answers at once with "Starting update…", until the build reaches its first step. When main
refuses a press of the chip, the Command palette or the toast, a toast says why (see the toasts above); in Settings the
reason shows under the line. There is no toast while a build runs: the chip is the sign of
it. Once a restart into an Update (or a roll back) began, the chip says "Restarting…" until the window closes.

**A failed build** leaves the running Stable copy as it is. The chip's tooltip names the failure, the toast "Update
failed" offers "Show log", which opens `build.log` in the system's program for it, and the Health row says "update
failed" with the last line of the log, or with the reason when worfy itself has one. When git, node or pnpm is missing from the PATH, nothing runs: Settings says
"Updates need git, node and pnpm: <missing> not found. See Settings → Health.", and Health names the tool with the
command that installs it. A git step that runs longer than 30 minutes is stopped and fails the build. A full disk is a
failed build like any other: there is no check of free space before. A failed build removes the app it left in `dist` of
the clone. The hash of the dependencies that found no room does not fail a build: the next one installs them again. When there is still no room to write that it failed, worfy keeps the end of the build in memory: every window
shows it, "Update worfy" works again, and the next write of `state.json` carries it into the file. A build that could not even
begin, because the log or the state could not be written, is a failed one too, with the reason and without a log. When another build is ready then, that one stays ready:
"Update worfy" is refused with the reason, and a build that "Update automatically" begins says it only in the log of worfy. No build
begins once a restart into an Update does. After a restart of
worfy a build the file still calls running is none: the commit counts as never built. worfy does not build a failed commit
again by itself: the next new commit of `main` is built as usual, and "Update worfy" builds the same one again.

**The restart.** A built Update is installed by a press of "Restart now" or "Restart when idle", in the toast, the
version popover, Settings or the Command palette, or at a Wave boundary when that switch is on (above). "Restart now" is always offered; while something works, "Restart when idle"
stands next to it. Nothing works when no Session is in a turn (busy or waiting for a permission), no Session has a
background task or a request that waits for the person, no message in a Session's queue goes by itself (one that waits up to
30 seconds for the report of a background task; a held queue does not count), no scheduled run is under way, no Autopilot run is at work and the
[Assistant's](assistant.md) chat works on no message: an answer of it that has not come and its question that waits for Allow are
work, its own wakes are not. A scheduled run
([Schedules](schedules.md)) is under way from its date to its end, also while no Session of it is in a turn: its worktree
is made (a slow `git fetch` takes up to 2 minutes), its Session starts or closes, its worktree is put away. Each of these
steps has its limit and the run its 2 hours, so the wait ends; a run that ended Needs you is over, and its Session counts
as any other. An Autopilot run that waits for the Limits, the budget or the Start window is not
at work: the restart suspends it, and after the start it goes on with the same wait. A run with a Wave in work, one that
waits to retry after an API error or for its Orchestrator, one that stops, and a stopped run that still waits for the
background tasks of its Orchestrator are at work. Terminals do not count: worfy closes their processes on quit anyway.
A move of a Project's workflow files between Full and Silent mode ([Projects](projects.md)) is work until it ends, for "Roll back" too. So is the open window of a check ([Acceptance](acceptance.md#a-sitting)): it closes with worfy, and what is typed in it goes.
"Restart when idle" restarts by itself once all is quiet. When worfy reads the state of its Harness from Claude Code and
Codex at that moment, or installs the Harness, this restart and the one at a Wave boundary wait for that to end, 2 minutes
at most: a worfy that has just been updated does so at its start. "Restart now" and "Roll back" do not wait. A turn that starts meanwhile makes it wait longer, and
quitting worfy drops it; so does the end of the wait at a Wave boundary, when that wait asked for it (above). A refusal
of the moment at the quiet keeps it waiting too: GitHub's comparison (below) could not be made, the next Update builds,
or the dialog of a roll back is open. worfy tries again after a minute, then after 2, 4, 8 and from then on 15 minutes, once nothing works,
and restarts into the build that is ready then. Any other refusal ends the waiting, with the toast "worfy did not restart: <reason>". "Restart now" pressed while something works restarts all the same: the press is the consent to
the quit's grace, in which worfy waits up to 60 seconds for the calls of the Sessions that may act outside the machine
(the window **Quitting worfy**), and to the suspension of the Autopilot runs. After the start the Sessions cut off and
the runs go on, and both name the Update as the cause (see [Sessions](sessions.md) and [Autopilot
faults](autopilot-faults.md)). A press of "Restart now" drops a waiting "Restart when idle". The roll
back is still refused while something works.

A [Canvas](canvas.md) that cannot be written to the disk holds a restart as work does, since its last changes would be
lost with nobody there to agree. worfy writes every Canvas right before a restart it makes by itself, "Restart when idle" and the one at a Wave
boundary alike. When a write fails, the restart waits and asks nobody; it comes by itself once the Canvas is saved. While
a Canvas is not saved the buttons are those of work, "Restart when idle" next to "Restart now". When only a Canvas held the restart to the end of the 3 hours at a Wave
boundary, the toast is "worfy did not restart: the Canvas of <Project> could not be saved: <reason>". "Restart now" does not
wait: before anything is started, every window asks "Restart without saving the Canvas?", with each Project whose Canvas
is not saved and the reason. "Restart and lose the changes" restarts, also when the 3 hours at a Wave boundary ran out
meanwhile; when another Update became ready by then, the press is refused and says so. Cancel or Esc leaves worfy open; the wait at a Wave
boundary then goes on, but a "Restart when idle" pressed before is gone. The roll back asks the same after its own dialog
(below), and so does a quit, see [Canvas](canvas.md). A quit pressed while the question of a restart stands takes its
place, and the restart is not made; no restart comes by itself while a question stands. Once worfy
has written every Canvas after all, the question closes by itself, as if you had pressed Cancel: what you asked for is not
made, so press it again, and a restart that waits goes on. On a disk that refuses every file of worfy no restart into an Update is possible, as `restart.json` cannot be written either.

The same question names the [Assistant's](assistant.md) chat. When "Restart now" is pressed while it works on a message, every window asks
"Restart while the Assistant’s chat is working?": its answer would be cut off, what it did until then stays, and the step it is
at may stay half done. "Restart anyway" restarts; Cancel or Esc leaves the chat at work. When a Canvas is not saved either, one
question says both. When the chat is done while the question stands, and no Canvas is left, the question closes by itself, and
what you asked for is not made. A quit asks the same, "Quit while the Assistant’s chat is working?"; a shutdown of the system does not.

Right before the restart worfy asks GitHub's comparison again whether the build is ahead of the commit that runs now: the
copy that runs may have changed since the build began. A build that is that commit, behind it, diverged from it or
unknown to GitHub is not installed. It is set aside (the toast "ready" goes, and `state.json` keeps the reason as
`discarded`), and the press answers "<version> was not installed: <reason>". When the comparison cannot be made (no
network), the press of "Restart now" is refused and the build stays ready.

Then worfy writes `update/restart.json` (what the restart does, from which copy, and its cause, `update`) and quits,
and a separate process does the swap. It waits for worfy to quit, two minutes at most, then up to two
minutes more for every other process of the copy, such as the Claude Code of a Session that is still quitting. It moves
the copy that ran aside as `worfy-stable.previous`, puts the build in its place and starts it. The press is the consent
to the Harness of the new copy too (see below). When the swap is refused, for example because a process of the old copy
still runs at its place after the wait, nothing is changed: the old copy starts again and shows "worfy was not updated
to <version>: <reason>". The processes are looked at once more right before the swap: worfy opened by hand meanwhile, from the Dock
for example, is not replaced while it runs. It shows "worfy was not updated to <version>: worfy was opened before the restart had
ended: press Restart now again. Nothing was changed." as soon as the separate process has ended, and the build stays ready. Until
then, 10 minutes at most, "Restart now" and "Roll back" are refused with "the last restart has not ended yet: try again in a moment". On macOS
the separate process ends at once when worfy is opened while the processes of the old copy still quit; on Windows it waits its two
minutes, and the reason then says to quit the copy. For a process that did not quit the reason starts with what to do ("quit it, then press Restart now
again") and names its pid and program; the build stays ready.

A command worfy ran from its copy, such as `codex plugin list`, does not hold the swap for long. worfy ends its commands
when it quits. When one goes on all the same, because it does not listen for example, the separate process ends it: 20
seconds after worfy quit it asks the command to end (SIGTERM), and 5 seconds later it stops it (SIGKILL; on Windows
`taskkill` both times, with what the command started when all of that are programs of the copy, else the command alone). `restart.log` names each command it ended. It ends only a program of
the copy that it saw under this worfy while worfy ran and whose parent is gone, and right before each signal it checks that the pid still belongs to
that program with the same start time. What you or an agent started from a shell, a script of the Harness that still
works, and a worfy opened by hand are never ended.

worfy writes down each such command while it runs, its pid and when it started. When worfy crashes or is killed, the next worfy ends
at its start the commands that were left: SIGTERM, and SIGKILL 5 seconds later. It ends a process only when both
the pid and the time of the start are those written down (2 seconds apart at most). When the system does not say when the process
started, nothing is ended. Then the swap waits its two minutes for it and is refused, with its pid and program in the
reason. End that process yourself, in Activity Monitor or Task Manager, and press "Restart now" again.

A process of the copy that worfy did not start, such as the bundled Codex
run in a terminal, is not waited for: the swap is refused at once with "Codex is open in a terminal (pid N): close
it, then press Restart now again". worfy tells its own processes by their parents. On macOS a program that only has a path of the copy among its arguments, such as
`tail -f`, does not count; node, python, perl, ruby or a shell that runs a script of the copy does.

The copy that runs has the last word on how the restart ended. When it is the new one, the Update counts as installed, though the separate
process could not write `worfy-stable.json` or its result. When it is the old one and there is no result, worfy shows "worfy was not
updated to <version>: the restart left no result, and <old version> runs".

The restart needs the system's `node`; without it the press is refused with "node was not found: a
restart into an Update needs it (Settings → Health)".

**Harness after Update.** At the first start of the new copy, worfy installs that copy's Harness when the installed one
is outdated or missing, without a second dialog and only once. Claude Code takes it from the next Session on. A failure
shows "The Harness was not updated" with "Open Health", and the Harness line of the version popover shows its error state with Retry, with a red dot on the chip. The
toast does not come back at the next start once the Harness is there, by Retry or by hand. The old copy, opened before the swap,
leaves the install to the new one. The
details are on the [Harness](harness.md#installing-from-the-app) page.

**Harness out of date.** A Harness behind this copy's is shown in three places. The button "Update Harness" of the version
popover gets the accent and a dot, and the version chip an amber dot; the toast "Harness out of date: <from> → <to>" offers "Update", and the Health row "Harness plugin"
fails with "<from> → <to>" and "Update it to the Harness of this build". An older semver is behind in any build, though
the toast comes only where Update is on. For the same semver from another commit, worfy asks GitHub, and only while
Update is on; no answer from GitHub means no signal and the plain "Replace Harness".

**Roll back.** Settings → General → Updates, row "Roll back to previous version", button "Roll back". The row names the
copy: "Return to worfy <version>. Automatic updates wait for the next commit on main." A native dialog asks first: "Roll
back to worfy <version>?", "worfy quits, puts the previous copy back and starts it. Its Harness is installed too, unless
the one installed is newer.", with "Roll back" and "Cancel". It is refused while something works, and the
same process as for a restart does the swap. When nothing works but a Canvas cannot be written, worfy asks after the
dialog: "Roll back without saving the Canvas?", with the Projects and the reasons. "Roll back and lose the changes" goes
on, so a version that cannot write a Canvas can still be left; Cancel or Esc leaves worfy as it is.

Only one previous copy is kept. The copy rolled back from is removed, so the row then says "No previous version is
kept." and its button is inactive until the next Update. After a roll back, the commit rolled back from stays quiet: no
dot on the chip, no toast, no failed Health row, and "Update automatically" does not build it. Settings says "worfy is
back to <version>. Automatic updates wait for the next commit on main." The next new commit of `main` is offered as
usual, and "Check now" offers the quiet one again.

**When the new copy does not start.** The button of the roll back lives in the copy that runs. A copy that fails before
its window opens is rolled back by hand, with worfy closed. Next to the Stable copy lie the previous copy and its file:
`worfy-stable.previous` and `worfy-stable.previous.json`. On macOS, in `~/Applications`:

```sh
mv worfy-stable.app worfy-stable.failed.app
mv worfy-stable.previous worfy-stable.app
mv worfy-stable.previous.json worfy-stable.json
```

On Windows, in `%LOCALAPPDATA%`, the same three renames: `worfy-stable` aside, `worfy-stable.previous` to
`worfy-stable`, `worfy-stable.previous.json` to `worfy-stable.json`. The file names the commit the copy runs, and worfy
compares that commit with `main`. The script of the clone does the same with checks:
`node ~/"Library/Application Support/worfy/update/repo/scripts/install-stable.mjs" --rollback` on macOS. When the new
copy failed before it read how its restart ended, the first start after a roll back by hand sees that another commit
runs than the one the restart installed. It shows "worfy was not updated to <version>: <old version> runs instead: the
new copy did not start, or was rolled back by hand", and the commit rolled back from stays quiet, as after "Roll back".
A new copy that failed later has read that already: then the commit is not quiet, and "Update automatically" builds it
again; turn the setting off until a newer commit is on `main`.

**What's new.** "What's new" in the version popover opens a popover by the chip, in its place: "What's new in worfy <version>", a line
"<PR title> #<number>" for each PR merged between the copy that runs and the new version, newest first, and the first
action of the popover's worfy row as its button. The new version is the build that runs or is ready, else the Available update. The lines
come from one comparison on GitHub: the first line of each commit that ends with `(#<number>)`, as a squash merge writes
it. A commit pushed to `main` without a PR is not listed. A comparison lists 250 commits at most; with 250 the last line
is "…and more on GitHub", a link to the comparison page. The numbers and that link open in the system's browser. While
the list is read the popover says "Reading the pull requests on GitHub…", with no PR "No pull requests between this copy
and the new version.", and on a failure it shows the reason. There is no changelog file.

#### On Windows

- The Stable copy is the folder `%LOCALAPPDATA%\worfy-stable`, the previous copy `%LOCALAPPDATA%\worfy-stable.previous`,
  and the data of Update `%APPDATA%\worfy\update\`. The swap starts `worfy.exe` of the new copy.
- The restart needs `node.exe` on the Path. A `node.cmd` alone is refused: "the node found is no program worfy can
  start by itself (node.exe)".
- The clone checks out the bytes of `main` (`core.autocrlf` off), whatever Git for Windows asks for.
- `pnpm package` also writes an unsigned installer, `dist\worfy Setup <version>.exe`, which installs worfy into
  `%LOCALAPPDATA%\Programs\worfy`; SmartScreen asks before its first run (More info → Run anyway). The installer stops
  every running program whose path starts with that folder, so `pnpm install:stable` refuses a target inside it, around
  it or starting with its path (`…\Programs\worfy-stable`), a folder that holds `Uninstall worfy.exe`, and a folder that
  is neither empty nor an earlier copy. A folder with `worfy.exe` counts as an earlier copy and is replaced whole: keep
  nothing of your own in it.

#### On a Linked machine

Update belongs to the Machine that runs it. Every channel of Update is closed to a Linked machine, and each Machine
updates its own Stable copy.

### How it works

- **The source is `main`, read without sign-in.** worfy uses the public GitHub API and never the user's `gh` token: no
  request carries an Authorization header, and `GH_TOKEN` and `GITHUB_TOKEN` are not read
  ([ADR-0089](../adr/0089-update-builds-main-in-own-clone.md), point 1).
- **The build happens on the Machine, in worfy's own clone.** That needs no signed builds, and a repeated build fetches
  only the changes. The price is git, node, pnpm and the disk space of a clone on the Machine. The user's checkout is
  never used: it may hold uncommitted work and other branches, and worfy writes nothing into repositories of Projects
  ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)).
- **The trust boundary is a green `ci-ok` on `main` of worfy's repository.** Before every fetch the remote of the clone
  is set to the configured address again, and a commit is built only when it is an ancestor of `main` there. So an API
  that answers anything can name only a commit of the real `main`. The steps of the build run without `GH_TOKEN` and
  `GITHUB_TOKEN`.
- **The swap happens after worfy quits, by the system's node.** The files of a running app cannot be replaced, so the
  helper is `scripts/install-stable.mjs` of the clone, run by the system's `node` as a detached process. Its working
  folder is the folder of Update, not the Stable copy, which Windows would then refuse to move. As it comes from the
  clone, its fixes arrive with the Update itself. It writes its result to a file, and the next start reads it.
- **A restart is the user's press, or the consent of a switch.** A build takes minutes, and a restart in the middle of
  work would be a surprise. The press also stands for the consent to the new Harness, so there is no second dialog
  ([ADR-0089](../adr/0089-update-builds-main-in-own-clone.md), point 5). "Install updates at a Wave boundary" is that
  consent given once, and it waits for the end of the Wave in work rather than for a press
  ([ADR-0108](../adr/0108-work-continues-after-a-restart-of-worfy.md), Amendment 2026-11-29).
- **One previous copy.** The swap keeps the copy it replaces as the previous one and removes the one kept before. A
  manual `pnpm install:stable` keeps none: it removes the copy it replaces, as before.
- **Temporary folders next to the target.** While `pnpm install:stable` works it keeps `<target>.installing-<pid>` and
  `<target>.replaced-<pid>` next to the target, and the next run clears what an interrupted one left; keep nothing of
  your own under such names.
- **Not here: signed builds.** GitHub Releases, `electron-updater`, the Developer ID signature, Apple notarisation and
  the signature of the Windows installer stay in E4 of the [roadmap](../roadmap.md)
  ([ADR-0089](../adr/0089-update-builds-main-in-own-clone.md), point 8;
  [ADR-0019](../adr/0019-harness-claude-code-plugin.md)). On macOS a copy built by Update is signed ad hoc, as one of
  `pnpm install:stable` is.

### Implementation

| What | Where |
|---|---|
| The GitHub API without sign-in: head of `main`, `ci-ok`, comparison, version | `src/main/update/github.ts` |
| Whether the head is an Available update; the schedule of the checks | `src/main/update/check.ts` |
| Where the Stable copy lies, which commit it runs, whether Update is on | `src/main/update/stable-copy.ts` |
| The state file `update/state.json` | `src/main/update/state.ts` |
| "Update automatically": which Update gets built, and the wait for a quiet `main` | `src/main/update/auto.ts` |
| The clone, the build, `build.log`, the missing tools | `src/main/update/build.ts` |
| Whether anything works, or a Canvas is not saved | `src/main/update/idle.ts`, for the Assistant's chat `src/main/assistant/session/chat-work.ts` |
| The question of "Restart now" and of the roll back about a Canvas that is not saved, and about the Assistant's chat at work | `src/main/quit-grace.ts`, `src/renderer/shell/QuittingDialog.tsx` |
| "Restart now", "Restart when idle", the roll back, the result of the last restart | `src/main/update/restart.ts` |
| Whether the Harness is read or installed now, which a restart by itself waits for | `src/main/harness/in-flight.ts` |
| The commands that end with worfy | `endOnExit` in `src/main/workflow/profile.ts` |
| The commands of the copy a worfy that crashed left at work | `src/main/update/left-commands.ts` |
| "Install updates at a Wave boundary": the message, the wait, its 3 hours, the record for the start after | `src/main/update/wave-boundary.ts` |
| The continuation of the Orchestrators after a restart at a Wave boundary | `src/main/agent/continuity.ts`, `src/main/agent/app-orchestrators.ts`, the texts in `src/shared/agent/continue-plan.ts` |
| The Harness at the first start after a restart | `src/main/update/harness-after-update.ts` |
| Harness out of date; the end of "The Harness was not updated" | `src/main/update/harness-lag.ts` |
| Whether a build step or the process of a restart that worfy left behind still runs | `src/main/update/left-process.ts` |
| What's new | `src/main/update/whats-new.ts` |
| The build number, and a version as the screen names it | `scripts/build-version.ts`, `src/main/build-number.ts`, `src/shared/version-number.ts` |
| The swap, `--keep-previous`, `--rollback`, `--wait-pid`, `--relaunch`, `--result` | `scripts/install-stable.mjs` |
| The `update` channels and the service behind them; the native dialog of the roll back | `src/shared/ipc/update.ts`, `src/main/ipc/update.ts` |
| Start and quit in the app | `src/main/index.ts` |
| The settings `autoUpdate` and `installAtWaveBoundary` in `app-settings.json` | `src/shared/settings/app-settings.ts`, `src/main/settings/store.ts` |
| The Health row "worfy version" and the Harness row | `src/main/first-run/checks.ts` |
| The snapshot in the renderer; the step texts, the elapsed time, "Starting update…" and the refusal toast | `src/renderer/update/store.ts` |
| The version chip, its popover and What's new | `src/renderer/shell/footer/VersionChip.tsx`, `src/renderer/shell/footer/version-dot.ts`, `src/renderer/update/UpdateChip.tsx` (the app row), `src/renderer/update/useChipFace.tsx`, `src/renderer/update/update-signal.ts`, `src/renderer/update/WhatsNew.tsx` |
| The toasts | `src/renderer/update/toasts.ts`, `src/renderer/update/fixed-toast.ts` |
| Settings → General → Updates | `src/renderer/settings/UpdatesBlock.tsx` |
| "Update worfy" in the Command palette | `src/renderer/palette/commands.ts` |
| The accent of "Update Harness" | `src/renderer/harness/harness-lines.ts` |

The files of Update are in `<data folder>/update`: `state.json` (during a step of a build also its process, `buildProcess`, and while commands of the copy run also those, `commands`), the clone `repo`, `build.log`, `restart.json` (what the
restart does, from which copy and by which process, `helper`; after a restart at a Wave boundary also the Projects told, `waveBoundary`), `result.json` (what the helper wrote) and `restart.log` (what the helper printed).
Environment variables for tests: `WORFY_UPDATE=1` turns Update on in an unpacked build, `WORFY_UPDATE_API` replaces the
GitHub API address, `WORFY_UPDATE_REPO` the repository of the clone, `WORFY_UPDATE_BUILD` the build command,
`WORFY_UPDATE_STABLE` the place of the Stable copy, and `WORFY_UPDATE_QUIET_MINUTES` the 20 minutes `main` must be quiet
(a whole number; `0` builds at once, a day at most).

Tests: the GitHub stub `test/update-stub.ts`; `test/unit/update-check.test.ts`, `test/contract/update-github.test.ts`,
`test/contract/update-state.test.ts`, `test/contract/update-build.test.ts`, `test/unit/update-build-light.test.ts`, `test/unit/update-idle.test.ts`,
`test/contract/update-restart.test.ts`, `test/unit/update-restart-late.test.ts`, `test/unit/update-left-process.test.ts`, `test/contract/update-restart-continuity.test.ts`, `test/unit/update-wave-boundary.test.ts`, `test/contract/update-wave-boundary.test.ts`, `test/contract/update-harness.test.ts`, `test/unit/update-harness-lag.test.ts`,
`test/unit/update-whats-new.test.ts`, `test/unit/install-stable-update.test.ts`, `test/unit/install-stable-left-behind.test.ts`, `test/contract/commands-end-with-worfy.test.ts`; the interface in
`test/unit/update-chip.test.tsx`, `test/unit/version-dot.test.tsx`, `test/unit/update-toasts.test.tsx`, `test/unit/updates-block.test.tsx`,
`test/unit/whats-new-view.test.tsx`, and the e2e tests `test/e2e/update-toolbar.spec.ts`, `test/e2e/footer.spec.ts`,
`test/e2e/update-toasts.spec.ts` and `test/e2e/update-settings.spec.ts`.

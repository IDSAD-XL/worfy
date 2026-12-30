# Projects

Three Features of a Project as a whole. **Full mode and Silent mode** decide where the files of the workflow live. The
**Project switcher** is the list of Projects and the choice of the one a window shows. **ADRs and HANDOFF** are read-only
views of two kinds of workflow documents. Terms are explained in [Concepts](concepts.md).

## Full mode and Silent mode

### Behaviour

The mode of a Project decides where its Workflow folder is. In Full mode it is the root of the repository, and the files
travel in its branches. In Silent mode it is a folder outside the repositories, and the repository gets no trace of the
workflow.

| | Full mode | Silent mode |
|---|---|---|
| Workflow folder | The Project root | A folder outside the Project's repositories |
| Repositories | One | One or several |
| Ticket status | The Ticket file in the checkout and on Ticket branches | The Ticket file in the Workflow folder, one status |
| What worfy watches | The Tickets root, the git refs and the list of worktrees | The Tickets root |
| Branch of a Ticket | Named by the Ticket: `<epic>/<NN>` by default | Named by the change; the `Branch:` line of the Ticket names it |
| Agents' marks (`review`, `check/<name>`) | Commit statuses of the PR's head commit | A marks file in the Harness home |
| Claude attribution lines by default | On | Off |

Full mode keeps its marks in the same file when the Profile finishes with `local-green` and the repository has no
`origin`.

In Silent mode the Harness keeps the repository clean. Its guard refuses a commit, a branch name or a PR text with a trace
of the workflow: an Epic name, `<epic>/<NN>`, an ADR or Ticket number, the path of the Workflow folder, `.scratch` or
`HANDOFF`. A diff's added lines are not checked for a bare Epic name. Each Session of such a Project is told where the
Workflow folder is, and agents write their Tickets and specs there without a question of the guard, also when it is the
default folder inside the Harness home.

**Choosing the mode.** The mode is chosen in the "Add project" dialog, and Silent mode is the preselected one. The
dialog opens only for a folder the Harness does not know. A connected Project changes its mode only by moving its
workflow files, the action beside `mode` in "Edit profile" (below). The one other place that sets a mode is the move of
an old Profile of schema 1 in the Harness migration form: it proposes Full mode when the Tickets folder is inside a git
repository and Silent mode otherwise, and the user may change the proposal.

**Moving between the modes.** "Move to Silent mode…" (or "Move to Full mode…") under the mode in "Edit profile" opens a
confirmation that says what moves, from which path to which; for Silent mode it has a Workflow folder field, and empty
means `<Profile folder>/workflow`, made with `git init` when it does not exist. A Silent Project over several repositories
gets no "Move to Full mode…": the form says it stays in Silent mode. "Move files" hands the move to
`harness/bin/profile-set --move`. The workflow files are the paths the Profile names relative to the Workflow folder: the
Tickets root (with the Epic specs and evidence), the folder of the Ticket and spec templates up to their first
placeholder when it lies outside that root, the state file, the ADR folder, the glossary and the lessons kept in the
repository. An absolute path stays where it is. The Product Session folder moves too, between its two fixed places:
`docs/product` in the repository and `product` in the Workflow folder; a workflow path that holds it moves it as it is. Their tracked files are copied to the other side and committed there, then removed with `git rm`
and committed on the side they left. Each commit message says where the files went or came from. Only then does the
Profile get `mode` and `workflow.folder`: Silent mode writes the folder's path, and Full mode writes `null`. The change is
committed in the Harness home's git. A Profile that says `attribution: "on"` itself, as each one connected in Full mode
does, keeps the Claude attribution lines in Silent mode too, since a value in the Profile wins over the mode's default. The confirmation
of a move to Silent mode says so and offers "Turn the lines off". Unticked, nothing changes and the answer says that the
lines stay; ticked, `attribution` is set to `off` once the files have moved.
The move is refused before anything is written, with the reason in the form's footer, when:
- the Project is already in that mode;
- the Project is over several repositories and the move is to Full mode;
- the repository or the Workflow folder has uncommitted or untracked changes (whatever `status.showUntrackedFiles`
  says), is no git repository of its own, or has no branch checked out (a detached HEAD);
- the Workflow folder lies inside the repository, also when a link on its path leads there, or a folder the move would
  make (or `git init`) lies inside another git repository;
- git ignores files under the workflow paths on the side they would leave (`.scratch/` or `*.png` in `.gitignore`): only
  tracked files move, and these would stay where worfy no longer reads them. The reason names the first five and the
  number of the rest, and says to add them to git (`git add -f`) and commit, or to take them out of there. A repository
  of its own among them (a clone inside `.scratch/`) can only be taken out;
- a workflow path has files on that side and git lists none under it: its name in git differs in case (a folder
  `ADR` for `adr`), or a link that git ignores leads there. The same when git lists files under both names; the reason
  gives the two;
- to Silent mode, the repository's folder is behind the main branch worfy shows in Full mode
  ([ADR-0107](../adr/0107-workflow-read-from-main-branch.md)): `origin/<main>`, or the local main with
  `local-green`. The move takes the files of the folder, so a Ticket changed, added or deleted in main would come back as
  it was or drop out of the list. The reason names main, the number of such files, the first five and the command that
  brings main into the folder, also into a branch with commits of its own (`git pull --no-rebase origin <main>`, or
  `git merge <main>`). Work of the folder's own branch that is not merged yet stops nothing, and neither does a
  branch merged by squash, continued after it or not. A file main changed and then took back does, while the folder still
  has the version main left. When that version came from a commit of the folder's own branch, merged by squash, the pull
  keeps it, since git sees no change of main there, and the next move takes it: for main's version run
  `git checkout origin/<main> -- <file>` and commit before the move. Without a common commit every difference stops the move, and without such a main branch
  nothing is compared. The move fetches nothing: main is as the last fetch left it;
- a file of the move already exists at its new place;
- a PR of a Ticket's branch is open, or gh cannot tell. A Ticket's branch is its `Branch:` line or the Profile's
  branch template for its Epic. gh is asked as the Profile's `github.account` (`gh auth token -u <account>`), and as the
  active gh account when the Profile names none or gh has no login under it. A repository without a remote has no PRs
  to ask about;
- a [Product Session](product-session.md) of the Project is open, idle or not: it writes only to the Product Session
  folder it was started with, so after the move it would go on writing to the old one. Close it, and open it again after the move.
  One of a Project inside this one is that Project's and stops nothing here;
- a Session of the Project in worfy is starting, busy or waiting for a permission, or its turn ended and a background
  task of it (a background Subagent, a command) still runs. Any other idle Session does not stop the move. A Session of the
  Project is one in the repository, in the Workflow folder or in a git worktree of the Project outside its root.
  worfy looks at the Sessions again right before the files move. A Product Session opened after that is named in the footer, to be opened again;
- to Silent mode, the [Epic overview](epic-overview.md) keeps unsaved edits that main does not have, sent with **Save**
  and not merged yet included: Silent mode shows none of them. An edit main had after the version it was made on and
  changed since is merged and does not count. The reason gives their number and the first five files: **Save** them and
  wait for the merge, or **Undo** them; an edit whose file main no longer has, or whose file is not
  UTF-8 text, has **Discard edit**. The move
  never deletes them. While the folder is read in place of main the overview shows no such edit, so the reason first names
  the command that brings them back: `git checkout --detach` with `local-green` and the folder on main or a Ticket's
  branch (check the branch out again before the move), `git fetch origin` or `git branch <main> origin/<main>` when no
  main branch is found. There an edit the checked-out commit has does not count either.

worfy checks the last three before it calls the script, so `profile-set --move` from a terminal does not know them.

The files Finder and Windows Explorer leave in folders (`.DS_Store`, `Thumbs.db`, `desktop.ini`) do not count when git
ignores or does not track them: they stop no move, a folder with nothing else in it is free, and they stay where they
are. One that git tracks moves with the rest, and the move is refused when a file of that name already stands at its new
place.

A file the receiving side's `.gitignore` ignores moves too (`git add -f`), and the footer names it. A failure half-way
puts both sides back as they were, and the Profile stays in its mode. A side that takes no change is such a failure too:
a folder that may not be written, a file another program holds, a git index that is locked. What to put back is read from
git and the disk, not from the steps that were done: a git that failed may have deleted a part of the files. The side the
files left is made whole first, and a copy on the other side is deleted only while its original stands there with the same
content. No file is written over: one that somebody wrote or changed meanwhile stays, and when it is in the way the
rollback stops there. The footer says "rolled back" only when both sides are whole again; otherwise it says the move failed and lists
what is in the way, and the marker below stays.

Sessions and people may work on both sides while the move runs. It takes and deletes the files it listed, by name, and commits only
those. When the side they leave gets a commit after the list was taken (gh may take seconds to answer), or a new or
changed file in the workflow paths, the move does not happen: moved again once they are committed, it takes them too.

Before it starts, the move writes a marker beside `profile.json` (`.move-in-progress.json`). It is removed once the
Profile is written or the rollback is whole. When worfy quits or the machine goes down in between, the form says a move
was stopped half-way: some of the files may be missing on one side until the next move. The next move rolls that one
back first and then moves (or only removes the marker when the Profile had been written). The answer says that the files
came back, or that none is missing, whatever comes of the new move. What a person did since is left as it is, and only what is in the way stops the
rollback; the reason says how to go on, and the marker stays until then:

- a copy was changed at the new place: take your version elsewhere, delete that copy, move again;
- something else stands where a moved file or its folder was: take it elsewhere, move again;
- another branch is checked out, and the move's commit is on the first one, or files are missing: the reason has the `git checkout` to run,
  and the worktree that has that branch open, if one does. Files are checked out by name, and only those that do not stand there.

The marker says when the move is about to delete the first file. Cut off before that, it took nothing from the side the files
leave, and that side is not touched: a Ticket somebody renamed or deleted there since does not come back.

A person's commit is never taken back. When one lies above the move's commit, or took what git had staged with it, the
files come back (or the copies go) as a change that is not committed yet: the reason has the `git commit` to run before
the next move, and so has every refusal until it is run (a stash would take these files out of the move). The command commits these
files by name and nothing else a person has staged; more than 20 names go into a list beside the marker
(`.move-files-repository`, `.move-files-workflow`), which the next move deletes. A Ticket somebody renamed or deleted after the move had
begun to delete comes back too: the reason says to delete it again first, with a plain `rm` (after `git rm` the command, which names
the file, fails); to delete all the files of that command, or the only one, it has a `git rm` to run instead, for nothing would be left to commit. When
they are gone already, the next refusal has the command that takes them out of what is staged. The reason names a file the history has another version of
since. Uncommitted changes and new files stop the rollback no more than that; the move after it refuses them as always. A file of the
move that is not as committed after the rollback is named: somebody edited it, or git was cut off while writing it. The
copies are deleted one by one by name: a folder goes only once it is empty, and a repository the move made only with no
commit or file of anybody else in it. A marker that
cannot be read is refused with what to do: check both sides, put back by hand what that move left, then delete the
marker. A signal to the script alone does not stop it between two steps; one sent to its whole process group (Ctrl+C in
a terminal, worfy's own quit) also ends the git it runs. What that git did is not known, so nothing is put back then: the
answer says the move was interrupted, the marker stays, and the next move puts both sides back. That rollback may be cut
off in its turn, and the one after it goes on from there. A git ended without a warning (a power cut, SIGKILL at the end of the 30 minutes
worfy gives a move) may leave its `index.lock`: the next move names it and waits for you to delete it.
"[Restart when idle](updates.md)" waits until a move has ended. A quit does not wait for it.

**After a move to Full mode** the commit is on the branch checked out in the repository, and worfy pushes nothing. While
the main branch worfy shows does not have that commit, the list of Tickets is empty or old: the footer names the branch
with the commit and that main branch, and says the Tickets appear once the commit is in it. The confirmation says so
before the move. With `local-green` and the folder on main, worfy shows the folder, and the Tickets are there at once.

worfy's watches of the Project close for the move and open again after it, where the files are now: the Tickets, the
documents (ADRs, `HANDOFF.md`) and the cached layout of the Project are read again. When the form has unsaved edits the
button waits for them to be saved or cancelled, because the form reads the Profile again after a move. A Project of a
Linked machine shows no move.

The qmd collections `<name>-docs` and `<name>-tickets` keep indexing the old place: the footer names them after the move.
`harness/bin/qmd-collections` does not move them while the Profile names collections, so they are made again by hand:
1. `qmd collection remove <name>-docs` and `qmd collection remove <name>-tickets`;
2. `harness/bin/profile-set -C <repository> --field qmd --read` prints the fingerprint of the Profile's `qmd` field;
3. `harness/bin/profile-set -C <repository> --field qmd --expect <fingerprint> --reset` removes the field;
4. `harness/bin/qmd-collections <name>` makes the collections at the new place and names them in the Profile again.
   `<name>-memory` keeps its path, so it is taken as it is.

**"Add project".** The "+" of the Projects section opens it, and "Connect…" of Getting started asks for the same thing,
with the sidebar collapsed too. The header names five steps: Folder, Mode, Harness, Draft and Review. The footer says that
nothing is written until Connect.

**The account step.** When a Vendor has two Vendor accounts or more on the Machine of the Project, "Add project" first
asks which account the new Project uses: "Claude account", "Codex account", one choice per such Vendor, each account by
its label, nothing chosen beforehand. Continue waits for a choice of every Vendor asked about, and Cancel ends "Add
project". The choice is written into the settings of a Project new to the list (`vendorAccounts`) before the Project
becomes active, so its Orchestrator starts on it. A Project already in the list keeps its own account. With one account
of each Vendor the step is not shown, and nothing else changes.

1. **Folder.** The system folder picker. What the folder is decides what comes next:

   | Folder | What happens |
   |---|---|
   | The Harness knows it | It joins the list at once and becomes active. No dialog |
   | A git repository | The dialog opens |
   | A subfolder or a linked worktree of a repository | Its repository root is taken, and a notice says so |
   | Outside git, with two or more repositories as direct subfolders | The dialog opens for a Project over several repositories. Folders with a leading dot are not counted, and neither is a linked worktree: it is part of its repository |
   | Outside git, with one repository | Refused: choose that repository itself |
   | Outside git, without repositories | Refused, with the reason; `git init` in a folder makes it a repository |
   | git could not read it: it belongs to another user, it is a worktree whose repository is gone, git is not installed or gave no answer within 5 s | Refused with git's own words, the command git gives included, and never called "not a git repository". In a folder over several repositories the dialog lists such a repository apart, with the reason, and connects the others; with fewer than two others the folder is refused with that reason |
   | The Harness could not answer whether it knows the folder | Refused, with the reason. The folder is not treated as new |

   git runs here with the environment First run checks it in. When it is not found there, worfy reads that environment
   again, so git installed a moment ago works without a restart of worfy.

   When the profile script is missing and the Harness step would stop the dialog anyway, the folder does go on, and that
   step says what to do.

2. **Mode.** Two cards. In Silent mode a field shows the Workflow folder. The default is a new folder
   `<Harness home>/projects/<name>/workflow/` with its own git history, or the folder itself for a Project over several
   repositories. "Choose…" takes another one, and "Use default" goes back. A chosen folder must exist and lie outside the
   Project's repositories, and it is taken as it is. "Write draft" goes on.
3. **Harness.** The Harness plugin must be installed, enabled and of this build's version. Otherwise the dialog names the
   reason and offers "First-run checks…".
4. **Draft.** A Claude Code Session reads the folder and proposes the Profile. The dialog shows its last action. Stop ends
   the Session and goes back to Mode with "Stopped: no draft was written."; pressed while git or the Harness is still
   asked, it lets no Session start. A failure shows the reason with "Back" and
   "Try again".
5. **Review.** A form over the draft: the GitHub account, the name, the commands, the Gate commands, the Ticket branch, the
   finish, the review lenses, the MCP servers, the languages, the attribution and `rules.md`. The mode and the Workflow
   folder are shown and cannot be edited here, and all the Profile fields can be read as JSON. Every edit is checked by the
   Harness after 350 ms without another edit, and a problem appears under its field. "Connect" stays inactive while a check
   runs or could not run, while the accounts are read and while any problem is left.
6. **Connect.** The Harness writes the Profile, and the folder joins the list and becomes active. This may take up to
   30 minutes, because the write may index the Project for qmd. A skipped qmd step comes back as a notice, and the Project
   is connected anyway.

**The team reviewer offer.** Once a folder new to the list is added, by Connect or as a folder the Harness knows, worfy runs
`review-history probe` of the Harness in the background, with the Profile's GitHub account and a 2-minute limit. When the
team's reviewers left 30 substantive comments in the last 12 months (`voice: yes`), the Project gets an `action` toast
"Build a reviewer in your team's style?" with "Build" and "Later". "Build" opens a new [Session](sessions.md) in the
Project's root on Claude Code, whose first message is `/worfy:human-review-setup`. "Later", or closing the toast, saves
`humanReview.offer: "later"` in the Project's settings, and the offer is not made again, after a restart or a new add
alike. `voice: no`, no `origin` on GitHub, no gh, a failure or the time limit show nothing; the log gets one line. When
the Profile's account could not be read, the probe does not run, and that line says why. A Project whose reviewer is built already gets no offer. What the reviewer is, how it is built and checked, and who gets it:
[Team reviewer](human-review.md).

**The reminder to update the team reviewer.** Each time a window makes a Project active, it asks main whether the
reminder is due. It is due when the reviewer is built, its date (as "Team reviewer" shows it below) is more than 30 days
old, and no reminder came in the last 30 days. A due reminder is saved first, as `humanReview.remindedAt` in the Project's
settings in worfy's data folder, so it comes once: in one window, and not again for 30 days. The Project then gets an
`action` toast "Update your team reviewer?" with "Update" and "Later". "Update" opens a new Session in the Project's root
on Claude Code whose first message is `/worfy:human-review-setup --refresh`: the skill reads only the pull requests since
its last analysis, shows the rules it adds, changes and removes, and replaces nothing until the person accepts. "Later"
and closing the toast only close it. The reminder reads the private folder and nothing else: no Harness script, no
GitHub, no model. A read-only screen of a Linked machine does not ask.

Esc and Cancel close the dialog and stop a running draft, but not while Connect writes. A click outside closes it only on
the Mode step. Once the mode, the Workflow folder or a field of the draft is changed, a click outside does not close it,
and Esc and Cancel ask "Close without saving your edits?" first, on every step: "Discard edits" closes the dialog, "Keep
editing", Esc or a further edit goes back to it. A draft nobody changed is lost work of its Session too, with the account
the form chose by itself or a change taken back: there the question is "Close without connecting? The draft Claude wrote
will be lost.", with "Keep draft" and "Discard draft". "Choose another folder…" and "First-run checks…" ask the same, and
go on once the edits or the draft are discarded.

A step that answers late, for example of a slow Linked machine, changes nothing on screen once "Add project" was closed or
started anew: it opens no window, and the open one keeps its folder and answers. A Project the late step did add joins the
list; one added on this Machine is its active Project by then, so the Canvas under the open window switches to it, unless
a page of the active Project may hold unsaved changes ([Browser](browser.md)): that Project stays then, without a
question, and the new one waits in the list.
Another folder always starts the form from its first step.

Collapsing the sidebar (⌘B) closes no window of the Projects section: "Add project" and its steps, "Project settings…" and
"Remove project…" stay with what was typed in them. While the Projects section is not on screen, with the sidebar collapsed
or hidden or another section in it, a toast says why something failed, a folder that does not fit for example. Any other message
waits above the list.

**The GitHub account.** The form lists the accounts gh knows for the hosts of the folder's `origin` remotes, each with its
write access. Preselected is the active account with write access, else the first account with it, else none. The choice
sets two Profile fields: `github.account`, and `workflow.finish`, which is `pr-green-ci` with write access to every such
repository and `local-green` otherwise. "No account" means no account and `local-green`, and so does a folder with no
`origin` on a GitHub host or a machine without gh. "Sign in with gh" runs `gh auth login` in a terminal inside the dialog,
and the accounts are read again when gh exits. gh older than 2.81 has no JSON output for `gh auth status`: the accounts
are then read from its text output, an account whose sign-in failed or timed out with its state. gh older than 2.40 has
no `gh auth token -u`, so the step fails with its version and the command that updates it (`brew upgrade gh`, on Windows
`winget upgrade GitHub.cli`); so does a text that names no account while gh exits with 0, asking for gh 2.81 or later.
Without gh at all the step names `brew install gh`, on Windows `winget install GitHub.cli`.

An `origin` by a name of your ssh config, as `git@github.com-work:owner/repo.git` for a second account, counts as one on
github.com when that name stands for it: worfy asks `ssh -G <name>`, which prints the settings and connects to nothing, and
keeps the answer for a minute. `ssh.github.com`, GitHub's ssh server on port 443, is github.com too. The PR inbox, the
`GitHub access` row and the other views that list a Project's repositories on GitHub go by the same rule. An `https` address
is taken as it stands, and so is an ssh name when ssh is missing or gives no answer within 10 seconds. The links to PRs and
commits (Run history, a Ticket's Evidence) lead to the page on the real host too, a GitHub Enterprise one included. A server's
own name, as `ghe.example.com`, `gitlab.com`, `git.dc1` of an inner network or an IP address, stays in the link also when the ssh config sends its ssh to another
host, unless that host is github.com. A name ssh gives no other host for stays as well; only one that no server can have,
as `github.com-work`, gives no link. A dot at the end of a name (`github.com.`) counts for nothing.

The write access of each account is asked with that account's own token. For a repository on a GitHub Enterprise Server
host the token goes to gh as `GH_ENTERPRISE_TOKEN`: gh reads `GH_TOKEN` only for github.com, and without it would ask
as the host's active account. A `GH_TOKEN` or `GITHUB_TOKEN` in the login
shell's environment (on Windows, in the user's variables) still reaches gh here. With one set, "Sign in with gh" starts
nothing: gh would take the variable over any account it signs in, and `gh auth login` refuses while it is set. The box names
the variable, never its value, says why, and shows the command that removes it, with **Copy**: `launchctl unsetenv GH_TOKEN`
on macOS, `[Environment]::SetEnvironmentVariable('GH_TOKEN', $null, 'User')` on Windows, `unset GH_TOKEN` elsewhere. The
variable is to go from the shell startup files (on Windows, the user variables) too; then worfy is restarted.

**GitHub Enterprise.** For a Project whose repository is on a GitHub Enterprise Server host, only this account step uses
that host. PR and CI badges, the Work track and the PR inbox read github.com only: the badges ask gh for the account's
github.com token, the Work track asks github.com's API by the `origin`'s owner and name, and the PR inbox lists only
repositories on github.com.

**`github.account` and Health check.** After the Project is connected, Settings → Health has a `GitHub access` row for it when
an `origin` of its repositories is on github.com ([Gate and GitHub](gate-and-github.md#github-access)). The row says whether
`github.account` is set, whether gh has a login for it, whose token gh takes — the account's, `GH_TOKEN` of the environment or
gh's active account, by name only — and whether that token reaches each repository (401: it does not work; 404: no access).
With `github.account` empty and exactly one login of gh on github.com that may push to every repository, its `Use <login>`
button writes `github.account` with that login through `bin/profile-set --field github.account`, on the click alone, and the
row is checked again. worfy never sets the account, or switches to a stored one, by itself.

**What the form starts with.** The form has no language of reports: it is the user's, in `user.json` of the Harness home, and the
new Profile carries none, even when the Session proposed one. In Silent mode the
attribution starts as `off`, whatever the Session proposed, and what the user picks in the form is written as picked. In
Full mode it stays as the Session proposed. For a git repository the worktrees go under `.claude/worktrees/` of the
repository.

**A Project over several repositories.** It is always in Silent mode: the Full mode card is inactive and says so, and main
refuses Full mode for it at the draft and again at the write. Each Ticket says which repository it belongs to with a
`Repo:` line. With two or more repositories a Ticket Node shows a chip with that name, or `no repo`. A Ticket shows the
Gate, PR and CI of its own repository, and a Ticket without a repository shows none. The folder itself has no branch, so
the list shows `—` for it. A [Schedule](schedules.md#a-project-over-several-repositories) of it runs over all its
repositories at once, and is accepted only while each of them is a git repository.

**A Ticket over several repositories.** One change may span a library and its consumer: the Ticket then has a `Repo:` line
for each, one `Branch:` for all of them, and a `PR: <repo>#N` line for each PR. worfy shows it as one Ticket:

- Its Ticket Node chip names every repository, in the order of the `Repo:` lines: `lib, app`.
- Its Gate, PR and CI badges come in one row per repository the Project has. The repository's name stands on its own line
  above the row's chips. The branch is asked for in each repository, and each row shows that repository's own PR, CI and
  review verdict. A repository the Project does not have gets no row.
- "Open PR" becomes a menu with one item per repository's PR, such as `lib PR #41` and `app PR #118`. With a PR in only one
  repository it stays one button.
- On the Pipeline board it has one card. The card has a row per repository with its PR and state: `lib #41 · merged`,
  `app #118 · open`, or `app · no PR` before that PR exists. The row's tooltip names the Stage that repository stands on,
  and a row whose CI is red has its own `failing` flag; no other caption gets a flag on a row. Once one PR is merged, the
  card says `1/2 merged`.
- The card stands on the Stage of the repository furthest behind. While a repository stands on the `release` Stage, the card
  says `waits for release lib-v1.4.0` for each `Release:` line not met yet, or `release lib-v1.4.0 not checked` when worfy
  could not ask. The line wraps on the narrow column rather than being cut. Once the release is out, the line goes away.
- The PRs say nothing about each other. Their link is shown only on the board and in the Ticket file.

A Ticket of one repository looks as before: one chip, one row of badges, and no PR rows on its card.

**When the Harness gives no answer.** Each Project is read through the Harness, and there are two ways of not getting an
answer:

| Case | What worfy does |
|---|---|
| No Profile: exit code 3, no script, a Harness older than Silent mode | Full mode, with the Project root as the Workflow folder and the Tickets in `<root>/.scratch` |
| The call failed: another exit code, a timeout, output of the wrong shape | The mode is unknown. In place of the Tickets worfy shows "worfy could not ask the Harness where the workflow of this Project lives:" and the first three lines of the reason. It asks again after 10, 30 and 60 seconds, then every 5 minutes, and needs no restart. HANDOFF and the ADRs are read from the Project root meanwhile |
| The Project folder is not there, for example on a disk that is not mounted yet | As for a failed call, with `Project folder not found:` and the path as the reason. Once the folder is there, the next ask, at most a minute later, reads the mode and the Tickets as if it had been there from the start. HANDOFF and the ADRs come with them, and nothing has to be opened; until then their views say that the folder is not there |

Without a Harness there is nobody to ask again: the Project is in Full mode at once, whether its folder is there or not.

**When a disk with a Project is pulled out while worfy runs,** worfy and its other Sessions go on. Within a minute the Epics
section says `Project folder not found:` and the path. Once the disk is back at the same path the Project is read again and
its changes are followed, with nothing to press ([Workflow](workflow.md)).

**A folder that goes away while worfy runs.** The mode is already known, so the Harness is not asked again. Within a minute
worfy says `Project folder not found:` and the path, also when the folder was moved as a whole, and looks for the folder every 2 seconds. When it is back, the Project
is read, and in Full mode the branches are followed again. A folder that comes back by copying may be there before its
repository is whole: worfy then shows the Tickets of the folder and asks git again after 2, 4, 8 seconds and so on, at most
5 minutes apart. Once git names the repository, the Project is read from it. A folder that was in no repository is not
asked about again, nor is one whose git does not start, unless its branches were followed before.

#### Windows

A new folder inside `%TEMP%` gets the sign `in %TEMP%` on the Folder step, with a warning that Storage Sense may delete its
files. Adding it stays allowed. A folder the Harness knows skips the dialog, and the Gate badge of such a worktree carries
the same sign.

#### On a Linked machine

With a linked computer, "Add project" first asks for the Machine: this one, then the linked computers by name. A Machine that
is asleep, not online, without access, read-only or with a changed certificate cannot be chosen, and says why.

The system picker opens only on its own Machine, so a Linked machine's folder is chosen in a browser inside worfy. It
starts in the home folder of that Machine, has "Up", "Home" and "Show hidden folders", and shows at most the first 2000 folders by
name. A press on a folder, "Up" or "Home" while another folder opens takes its place. Every step then runs on that Machine, and the dialog says so. It offers no gh sign-in and no first-run screen. The
Project joins the list there without changing that Machine's active Project, and this window opens it.

The link waits 30 seconds for an answer. A longer draft or write goes on there, and the dialog waits for its end; Stop
ends the draft. When the connection is lost the dialog says so: "Try again" takes the same draft, Connect asks how the
write ended, and a new one starts only when worfy was started again there. A worfy there too old to be asked is named.
The form stays open to edits meanwhile, but no check of it runs until the end of that write is known: a Project it has made
would stand in its own way, with its name and gate keys taken. The message about the lost connection stays, and Connect can be
pressed after any edit and after "Check again" of the accounts. What Connect then learns:

- The write is done: the Project opens with the form as Connect sent it. When the person has changed the form since, the notice
  says that the later changes are not in it and are made in "Edit profile…". An account the dialog chose by itself as it read
  the accounts again is no such change.
- The write was refused: its problems are put on the form only when the form is still the same. Otherwise the dialog says that
  the earlier one was refused, and checks the form as it is now.
- Nothing was written: Connect writes the form as it is now.

A window of the Linked machine itself loads again after a cut of the link longer than 10 seconds, and the dialog comes back
in it at its step. The same happens after any other load of a window, such as View ▸ Reload on this Machine or "Reload
window" after an error:

- The folder, the mode, the Workflow folder, the accounts and the edits of the Review form are as they were. When gh gives
  no answer, the form stands without an account until the next answer, which brings back the account the person picked and
  the finish they chose for it.
- A draft that was being written is waited for, and no second Session starts. When worfy was started again on that Machine,
  the dialog says that the draft is gone, and "Try again" writes a new one. The last action of the Session is not shown
  over a new link.
- A Connect under way is asked for its end first. When the Project was added meanwhile, the dialog says so and opens it.
  When nothing was written, it says that, and Connect writes the form.

This is kept for that one window and the Machine it shows, until the dialog is closed or the Project is added. The steps
before the dialog, choosing the Machine, the accounts and the folder, start from the beginning.

### How it works

- **worfy is a view over the workflow** ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)). It asks the Harness
  where the files are, and "Add project" writes only through a Harness script. Its own state stays in its data folder
  ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)).
- **The Profile is entirely on the Machine, and the Workflow folder has one layout in both modes**
  ([ADR-0042](../adr/0042-profile-on-machine-full-and-silent-modes.md)). `HANDOFF.md` and `docs/adr/` have the same places in
  it, so one reader serves both modes.
- **The draft Session can change nothing.** It has only Read, Glob and Grep, and everything that writes, reaches the network
  or starts agents is taken away and refused. It reads only inside the picked folder, its own working folder and the
  Harness plugin's folder: a Read, Glob or Grep of a path elsewhere, a link out of the folder included, is refused. It
  has no shell, so what only a command could tell (remotes, branches) is read first by a Harness script and handed to it
  as data. worfy then sets over the answer the values it owns: the mode, the
  Workflow folder, the worktree root, no language of reports (it is the user's, not the Profile's: a `language.reports` the
  Session proposed is dropped), no GitHub account and the Profile name in each Gate entry.
- **The draft leaves no Session behind.** Its request runs in worfy's own folder `<WORFY_DATA_DIR>/terminal-ai`, reads the
  picked folder as an extra folder by absolute paths, and Claude Code keeps no transcript of it. So once the folder is a
  Project, its Sessions list holds no Session the person never started, and the facts of the draft stay nowhere on disk.
- **What Connect writes**, all through `harness/bin/project-connect`: `profile.json` and `rules.md`, the Gate registry
  entries, the default Workflow folder with `git init`, and one commit in the Harness home. A failure half-way rolls it back.
  Two writes at once, of a connection or a removal, take turns under the lock `.project-connect.lock` in the Harness home; the
  one that waited 10 seconds changes nothing and says to try again. The qmd collections come after that commit and outside the
  lock; their field of the Profile joins the commit under the lock again while it is still the last one. When another connection has
  committed meanwhile, the field gets a commit of its own; when the lock stays taken, the field stays uncommitted in the
  Harness home, and the answer says so. A write of a Profile by `harness/bin/profile-set` commits in the same Harness home, so it
  takes this lock too, for the write and its commit: when the lock stays taken, nothing is written and the answer says to try
  again. A move to the other mode takes it only once the workflow files have moved, and puts them back when it stays taken.
  In Silent mode the repositories get one thing, the line `.claude/worktrees/` in `.git/info/exclude`. Nothing goes into a
  working tree or `.gitignore`.
- **One Ticket, one repository** ([ADR-0045](../adr/0045-one-ticket-one-repository.md)), so each repository answers for its
  own checks. A Ticket may name several repositories, with a PR in each and a release Stage between them
  ([ADR-0104](../adr/0104-one-ticket-several-repositories.md)). main computes a Stage per repository, and the Ticket stands
  on the earliest one. The Stage carries `merged`, `release` and `prs`, a row per repository, and the board only draws
  them. The default attribution follows the mode, and a value in the Profile wins
  ([ADR-0061](../adr/0061-attribution-default-follows-mode.md)). Marks have two stores by mode
  ([ADR-0067](../adr/0067-pipeline-in-profile-and-sha-bound-agent-marks.md)).
- **A Ticket file outside the root stays reachable and bounded.** In Silent mode a Ticket and its links open from the
  Workflow folder and the Tickets root. A place that is the root of a disk or holds the home folder is left out, so a Profile
  naming one cannot open every file of the user to a link in a Ticket.

### Implementation

**Modules.**

- `src/main/workflow/folder.ts`: `ProjectLayout` and `readProjectLayout`, which asks `profile -C <root> --json` and
  `ticket root`. `projectLayouts()` is the app's cache, one answer per Project for 30 seconds.
- `src/main/workflow/profile.ts`: `readResolvedProfile` tells "no Profile" from "the call failed".
- `src/main/projects/connect.ts`: `ProjectConnector` runs the steps in main. `inspectFolder` and `profileKnows` are step 1,
  `harnessBlocker` is step 3, `applyChoices` sets what worfy owns. `src/main/harness/attribution.ts`: the default attribution.
- `src/main/ipc/projects.ts`, `src/shared/ipc/projects.ts`: the `projects.connect.*` channels.
- `src/renderer/projects/ConnectProject.tsx`: the dialog. `src/renderer/projects/GithubAccount.tsx`,
  `src/main/github/accounts.ts`: the account step; `src/main/github/ssh-host.ts`: the host behind a name of the ssh config;
  `src/main/github/auth-text.ts` reads the text output of `gh auth status`,
  for this step and for the Health check. `src/renderer/projects/FolderBrowser.tsx`, `src/main/projects/browse.ts`: the
  folders of a Linked machine. `src/main/projects/temp-folder.ts`: the `%TEMP%` rule.
- `src/main/workflow/reader.ts`, `src/main/workflow/watch.ts`: read and watch by the layout; a failed layout is asked again
  on `LAYOUT_RETRY_MS`, and a Project folder that is gone is looked for every `TICKETS_ROOT_RETRY_MS`.
  `src/main/workflow/marks.ts`, `src/main/workflow/stages.ts`: the marks of both stores.
- `src/main/ipc/shell.ts`: `workflowPlaces`, the places of a Ticket outside the root.
- A Ticket over several repositories: `stageOf` in `src/shared/workflow/pipeline.ts` gives `prs`, `merged` and `release`.
  `src/renderer/pipeline/PipelineBoard.tsx` and `board.ts` draw the card. `reposOfTicket` and `checksSourcesOfTicket` in
  `src/shared/ipc/checks.ts` name the repositories. `src/renderer/canvas/badges/ChecksBadges.tsx` and `use-checks.ts` ask
  each of them (`useChecksOf`, `useTicketChecksOf`), and `src/main/ipc/checks.ts` takes the Ticket's branch in each.
  `src/renderer/canvas/actions/OpenPr.tsx` offers each PR through `ActionMenu`. `src/renderer/canvas/nodes/TicketNode.tsx`
  draws the chip. `epic-layout.ts` and `ticket-card.ts` (`checkRowsHeight`) give the card room for it and for the checks
  rows, counted as they are drawn.
- `harness/bin/project-connect`: the check and the write; `harness/lib/write-lock.cjs`: its lock, the one of `profile-set` too.
  `harness/bin/silent-check`, `harness/hooks/guard.mjs`: the traces
  and the refusal. `harness/hooks/session-start.mjs`: what a Session is told. `harness/profiles/README.md`: the Profile field
  by field.

**Data flow of "Add project".**

1. `projects.connect.inspect` answers `added`, `new` or `rejected`. For `added` it has already called `ProjectStore.add`.
2. `projects.connect.draft` checks the folder and the Harness, runs `project-connect --facts`, starts the Session with the
   draft schema as its structured output, and sends `projects.connect.activity`. The Session is a single request through
   the oneShot part of the Claude Code driver (`vendorDriver('claude').oneShot`); a failure of it reads "The draft Session
   failed: " and its reason. The answer passes `--schema-only`, goes
   through `applyChoices` and then `--check`.
3. `projects.connect.check` runs `--check` on every edit, and an older answer is dropped.
4. `projects.connect.write` runs `project-connect` without arguments. `bin/profile -C` must then know the folder, and only
   then it is added to the list. The script has 120 seconds for the facts and the checks and 30 minutes for the write, and
   it is killed when the app quits.

**Main tests.**

- `test/contract/connect-over-link.test.tsx`: "Add project" over a real link that waits less than the draft and the write take.
- `test/contract/projects-connect.test.ts`: the steps with stand-ins and with the real scripts, the tools of the draft
  Session, the time limits, the attribution held to `bin/profile`.
- `test/contract/profile-draft-session.test.ts`: after the draft and Connect, the Project has no live and no history
  Session, and no transcript of the draft exists.
- `test/contract/project-folder-later.test.ts`: over the real Harness scripts, a Project folder that comes after worfy
  started, or goes away and comes back, in both modes, and no Harness at all.
- `test/e2e/projects-connect.spec.ts`: Silent by default, the draft, the form, Connect, the Harness not installed, the account.
- `test/e2e/silent-project.spec.ts`: a Silent Project and a Project over two repositories in the built app, with nothing
  written into the Workflow folder or the repositories.
- A Ticket over two repositories: `test/unit/pipeline-board.test.tsx` covers the card, its rows, `1/2 merged` and the release
  line, a closed PR, and the flags that stay whole. `test/unit/checks-badges.test.tsx` covers the badge rows, and
  `test/unit/canvas-actions.test.tsx` covers "Open PR". `test/unit/ticket-card.test.tsx` and
  `test/unit/epic-card-repos.test.tsx` cover the chip and the card's room. `test/contract/github-prs.test.ts` covers the
  branch taken in each repository.
- `test/contract/github-accounts.test.ts`: the accounts, also from a gh without `--json`. `test/unit/gh-auth-text.test.ts`:
  the text output of `gh auth status`. `test/unit/temp-folder.test.ts`: the `%TEMP%` rule.
- `test/unit/add-project-machine.test.tsx`, `test/unit/folder-browser.test.tsx`, `test/e2e/linked-add-project.spec.ts`:
  "Add project" on a Linked machine.

## Project switcher

### Behaviour

**The list.** "Projects" is the first section of the sidebar's rail. The sidebar's Project switcher does not filter it. A row shows a folder icon, the name of the folder and, on the
right, the checked-out branch: `HEAD` when detached, `—` when git cannot read it. The tooltip is the full path. The Project
the window shows is highlighted, and the toolbar repeats it as `<name> · <branch>`. The branch is read again when the window
gets focus and on every change of the list.

Without Projects the section says "No projects yet", the toolbar "No project" and the Canvas "Add a project to see its
canvas."

**Switching.** A click on a row switches, and so does `Switch to project <name>` in the Command palette, which lists every
other Project of the window's Machine. A row of the Pipeline section, or the notification of a Ticket that waits for the owner,
opens its Project the same way and shows its Pipeline board. The switch applies to the Canvas, the Session view and the
Pipeline board. A click on a row and the palette's command keep the view on screen: the conversation shows the
Orchestrator of the Project now open, the Canvas its Canvas. A window that loads again, as one that moves to a Project
of another Machine, starts on the view "Open worfy on" names ([Project panel](project-panel.md#the-start-of-a-window)).
"N need you" on a Project's card opens the Project, then its Orchestrator's conversation with the Project panel on Work.

- The active Project is one per Machine, and every window of the Machine follows it.
- The list and the active Project survive a restart.
- The Orchestrator of the newly active Project opens. The Orchestrators of the other listed Projects are not closed.
- The switch writes nothing into any repository.
- While a page of the Project's [Browsers](browser.md) may hold unsaved changes, the switch asks first, and "Stay" keeps the
  Project. A removal asks the same way.

**What a switch shows first.** The screen changes once.

- A Project the window has shown before is there at once, as the window left it: its Epics, Pipeline, Sessions and
  Results, the Orchestrator's conversation, In work, and the Canvas with its camera. worfy reads all of it again behind
  that, and the fresh answers take the place of the old ones. A read that fails shows its reason instead of the old copy.
  The pickers under the input field name the last known model, effort and permission mode and the number of Habits at once,
  so no button moves later unless one of these did change; a list of models that can no longer be read, or of a Session that
  has closed, is not kept; the list of Habits itself opens once it is read.
- Until the Tickets are read again, an action that starts or writes something by them is inactive, with the tooltip
  "Reading the Tickets again…": Ship ticket, Run wave, Autopilot and its queue, the actions on a pull request, the build
  of a Code story, the Command palette's rows of these, an answer to a Ticket, a Binding made or removed by hand, Restore
  in the Archive, Show in the Session history of a Ticket or an Epic. Resume, Show and Archive of a Session wait with
  "Reading the Sessions again…". "Re-pack" and "Arrange by Epic" can be chosen at once and move the Nodes after the read;
  when it fails they move nothing. Nothing counts the old copy as news: no toast, no new Session Node and no question to
  GitHub comes of it.
- A Ticket or an Epic asked for meanwhile is centred on the Canvas where the old copy has it, and once more when the
  fresh read puts it elsewhere, unless you have taken the camera since: a press, a scroll or Tab on the Canvas, a zoom key,
  a step in the find bar, or "Show family". A Ticket the old copy does not have is waited for. Of several requests, to an
  Epic, a Ticket, a Session or another Node, the last one alone moves the Canvas.
- A Project the window opens for the first time has nothing to show yet, so the Project before it stays on screen until
  the parts of the new one are read, 0.8 seconds at most. Meanwhile the Projects section marks the chosen Project, and
  clicks and keys go to neither Project. Once it has lasted 0.15 seconds, the switcher says "Opening <name>…", under "All
  Projects" too and for a screen reader, and the pointer over the views is that of a wait.
- Only a pick of another Project is taken meanwhile, and it replaces the first. So does a click on a notification: what it
  opens stays on screen. An opening that gave way opens nothing more: a Pipeline board, a pull request, an Epic or a
  Session asked for with it does not open in the Project that is on screen instead.
- Nothing of the Project before passes over to the one that opens: a Ticket open in the Project panel, the find of the
  conversation and its Sequence view are closed.
- What the window keeps is in its memory alone. It goes with a Project removed from the list, and a new window, a window
  loaded again and a window on another Machine start without it.

Adding a listed Project the Harness knows selects it and says `<name> is already in the list.`

#### The pause of a Project

One button in the toolbar pauses the Project the window shows, and the same button resumes it. Paused, it says "Paused",
and the Project's row in the Projects section carries a chip with the pause mark; its tooltip and its name for a screen
reader say "Paused". Every window shows the same state at once.

In a paused Project worfy starts nothing new by itself:

- no Session goes on after a restart of worfy, an Update included ([Sessions](sessions.md), "After a restart");
- Auto-continue sends no continuation of a turn outside an Autopilot run ([Orchestrator modes](orchestrator-modes.md));
- the Assistant and worfy wake no Orchestrator and continue no Session ([Assistant](assistant.md));
- an Autopilot run that a restart cut off does not go on ([Autopilot faults and recovery](autopilot-faults.md));
- a Schedule of the Project starts no run at its date, a catch-up included: its history gets the line "Skipped:
  Project is paused", with no notification;
- a scheduled run that a restart cut off does not go on: it ends Interrupted, with a notification.

The pause is read at the moment something would start, not when its timer was set. A start already under way when the
button is pressed goes on, as a running turn does: the pause stops no turn and no Autopilot run. A run under way sends
its next Waves; its own Stop ends it. What the user starts by hand starts as ever: a message, Continue, Retry now, Wake,
Start Autopilot. Resuming the Project lets what waited go on.

The pause is the file `pause.json` in the Project's data folder, so it survives a restart of worfy. A Project is paused
while that file exists, whatever it holds: a broken file, or one a newer build wrote, never resumes a Project and never
holds worfy up. Removing the Project from the list does not end its pause.

**The context menu of a row.**

- "Project settings…" holds the message templates of "Ship ticket", "Run wave", "Process gate queue", "Draft replies",
  "Fix checks", "Resolve conflicts", "Address comments" and "Record owner check", with the placeholders `{epic}`, `{NN}`,
  `{wave}`, `{slug}`, `{branch}`, `{tickets}`, `{repo}`, `{pr}`, `{sha}`, `{item}`, `{verdict}`, `{platform}` and
  `{copy}`. An unknown
  placeholder shows an error under the field and turns off Save. "Draft replies" (`/worfy:pr-reply {repo}#{pr}` with the
  plugin, empty with the old Harness) is the first message of a new Session on Claude Code for one pull request,
  `{repo}` its `owner/name` and `{pr}` its number; a placeholder it has no value for, or an empty template, refuses it.
  "Fix checks", "Resolve conflicts" and "Address comments" hand one pull request of the user to a Session of the skill
  pr-fix: `/worfy:pr-fix checks {repo}#{pr} {sha}`, `/worfy:pr-fix conflicts {repo}#{pr} {sha}` and
  `/worfy:pr-fix comments {repo}#{pr} {sha}` with the plugin, empty with the old Harness. `{sha}` is the head commit of
  the pull request, exactly 40 hex characters; anything else refuses the action. On a click worfy reads the pull request
  again and takes its head from that read. If the account waits for its GitHub rate limit, or the read fails (the network,
  an error of GitHub), the row and its head are the last ones read; the skill checks the head itself. When there is no row to
  go by, the click is refused with what GitHub or the network said (`owner/web#118 could not be read: …`). The click is refused too, with the reason, when the template
  is empty, Autopilot runs in the Project, the Project's Orchestrator is busy with a Binding to the Epic of the pull
  request's Ticket (its Wave fixes its own pull requests), the PR inbox has not read the user's GitHub login yet, the
  pull request is not the user's, comes from a fork, or is closed or no longer in the PR inbox, its reason is gone
  (`CI is no longer failing on 3f2a9c1`), GitHub has not worked out yet whether a new head has a merge conflict (`GitHub is
  still working out whether the pull request has a merge conflict on 3f2a9c1: try again in a minute`), or the screen is read-only. The text goes to the
  Session Node bound, manual or launch, to the Ticket of the pull request (by its `PR:` line or its branch), on Claude
  Code, not archived, whose transcript's last record is younger than 24 hours: worfy continues that Session when it
  runs no process, sends the text or queues it while a turn runs, and adds the line
  `worfy: Fix checks for owner/web#118 sent to this Session` (`… queued in this Session` while a turn runs), which the
  model does not see. Otherwise a new Session Node
  on Claude Code starts with the text as its first message, bound by launch to the Ticket when there is one. The order
  of the reasons on a button is a conflict (`DIRTY`), then failing CI, then changes requested or threads that wait for
  the user's answer. "Record owner check" (`/worfy:owner-check {epic} {NN} {item} {verdict} {platform} {copy} {sha}`
  with the plugin, empty with the old Harness) sends the owner's decision on one manual item of a Ticket to the skill
  owner-check, which writes the `owner-check` Evidence line: `{item}` is the item's number in the done section,
  `{verdict}` `pass` or `fail`, `{platform}` `mac`, `windows` or `linux`, `{copy}` `stable`, `installed` or `dev`, and
  `{sha}` the commit of that copy, 7 to 40 hex characters, or `-` when it is not known. A value out of these is refused.
  The default command gets one more word at its end, a short hash of the item's text, by which the skill refuses an item
  that changed while the message waited ([Acceptance](acceptance.md)); a template of your own is sent without it.
  The owner's comment is no placeholder: it follows the command after a blank line as the paragraph `Owner's words:`,
  each of its lines a quote (`> …`), so no template puts it inside the command. The text goes to the Project's
  Orchestrator, into its queue while a turn runs, and once it has gone the decision shows as "Sent" until its line
  comes. The click is refused, with the reason and nothing sent, when the template is empty, Autopilot runs in the
  Project, the item is not a manual item that waits for the owner, its text is no longer the one the owner saw (the
  Ticket file was edited meanwhile: reload the Acceptance view), or the screen is read-only. "Reset to default" puts in the defaults of the Harness found on the Machine now. On Windows
  the dialog also has the [Terminal shell](terminal.md). "Default vendor" (`defaultVendor` in the settings) is the Vendor
  "New session" lists first and a [Session](sessions.md) started without a pick runs on: None (Claude Code), Claude Code or
  Codex. "None" clears a saved one, and Claude Code is then the default. A value this build does not know reads as absent.
  The Project's [Orchestrator](sessions.md) runs on it from its next start: "New Orchestrator Session", or the next start of
  worfy. "Ship ticket" runs on Claude Code whatever is chosen. A Linked machine on a build without the field saves without it, and
  the saved value stays.
- "Claude account" and "Codex account" in General show only for a Vendor with two Vendor accounts or more on the
  Project's Machine. Each names the account the Project uses: the one in `vendorAccounts` of its settings, else the
  Vendor's first account. When a Vendor gets its second account, every Project of the Machine gets the first account
  written there, so adding an account moves no Project. Another account and "Change account" go to main at once, not
  with Save. While an Autopilot run of the Project goes on, the field says so and offers "Stop run"; the account changes
  only once the run has stopped. While Sessions of the Project run on that Vendor, the field lists them by name
  ("Orchestrator", "Claude Code Session 1f2e3d4c", "Session 0a0b0c0d" for one whose Vendor worfy does not know) and asks;
  "Stop Sessions and change" stops exactly those, then writes the account. Your messages in their queues go back to the
  fields of their Nodes, in their order and with their files, as Close of a Session Node does ([Sessions](sessions.md)); the list says so, for example
  "Orchestrator: 2 queued messages go back to its field". They are in the fields at once; the account changes when the Sessions
  have ended, which can take several seconds, also when two windows confirm the change at the same moment. A window closed or reloaded in those seconds leaves the Sessions stopped and
  the account as it was: change it again. A change that would lose them is refused and stops nothing: from an
  older window, from Assistant, or with messages in a Session on no Node. A stopped Orchestrator does not start again by
  itself: a message in its Session view starts it, and its next start uses the new account. The Limits a Claude Code Session reports count for the account
  it was started under, whatever the Project names by then. A Session that started meanwhile is named in a
  new confirmation. Save of the dialog never sends the field, and a client that does not know it keeps it. An account
  picked and not changed yet is an edit like the others: it stays through the Integrations tab, closing asks first, and
  Save saves the rest, keeps the dialog open and says to press "Change account" or pick the account in use again. The consent of
  the Project's [Schedules](schedules.md) does not change with the account.
- With edits of General not saved a press beside "Project settings…" does not close it, and Esc, Cancel and, on the
  Integrations tab, Close ask "Close without saving your edits?", as "Edit profile…" below does; what this list says is
  written at once is no edit. While a Save runs nothing closes the dialog, and an "Edit profile…" opened meanwhile keeps
  it open after the Save. When the settings are saved and only the own word list is refused, only the words are still an
  edit. The reason of a refused Save goes away once the settings are saved.
- "Project settings…" has two tabs. General holds everything on this list and is saved with Save. Integrations lists the
  accounts of services (Jira, Linear, Notion, GitHub, a custom MCP server…) worfy has signed in to on this Machine that
  the Project turns on, with Add integration, and under them the servers of Claude Code with Allow; its changes go to
  main at once, and it has Close, not Save. Which Integrations the Project uses is the field `integrations` of the
  Project's settings, not the Profile's. The whole Feature: [Integrations](integrations.md).
- "Team reviewer" in "Project settings…" shows the Project's reviewer in its team's voice: `Not built`,
  `Built <date>, <N> PRs`, or `Too little history: <N> of 30`. Its files live in the private folder of the Profile,
  `<Profile folder>/state/human-review/`. The reviewer is built when its skill, `.claude/skills/human-review/SKILL.md`, is
  there. The date is `kept_at` of `meta.json`, written when the person keeps the generator's result, else
  `fetched_at`, the last read of the history, and only without either the time the skill file was written. `<N> PRs`
  and the short history come from `meta.json` of `review-history`. After an update the person accepted, the date is
  that of the update and `<N>` adds the pull requests it read (`analysed_pull_requests`), until a whole build reads the
  history again. "Build" starts the same Session as the offer and closes the dialog, or says so in it and in a toast when
  the tab Integrations is open by then. Once built, "Update" takes its place and starts the
  Session of the reminder, with `--refresh`. "Delete"
  asks first, then erases that folder and nothing else. A read-only Linked machine sees the state without the buttons.
  Once built, the reviewer reaches every Claude Code Session of the Project that a person is at, as `/human-review`: the
  Orchestrator, "New session", "Ship ticket" and a Product Session. Each start reads the Profile folder and adds the private
  folder as an extra directory after the Cards folder. `skills.allowed` does not remove it. An Autopilot Session, the draft
  Session of "Add project" and a Codex Session never get it (ADR-0102). The whole Feature: [Team reviewer](human-review.md).
- "Code stories for PRs" in "Project settings…" is the switch of the Profile field `code_stories.pr`: on, the
  implementer is to write a Code story (a short step-by-step account of the change) of each ticket's PR. The field is
  the Profile's, because the Harness reads only the Profile. A Profile without it reads as on. A click writes `"on"` or
  `"off"` at once, not with Save, through `harness/bin/profile-set --field code_stories.pr`, and only while the Profile
  still has the value the switch read. If it changed in between, nothing is written: the dialog says so and shows the
  Profile as it is now. Any other refusal shows under the switch. A read-only Linked machine sees the value with the
  switch turned off. On, the implementer writes the story before the PR and checks it with `harness/bin/story-check`
  (`harness/skills/ship-ticket/story-pr.md`), and `harness/bin/land` does not merge a ticket's PR without its story
  (but for a PR only in the folders of `code_stories.exempt_paths`, [Code stories](code-stories.md)) or with a red check
  of it; off, neither happens. Either way, after the merge `land`'s documents PR appends to a
  ticket's story the step "What review found and what remains": the saved review verdict quoted as it is and the lines
  of the merged head it names, with no model call (`harness/skills/epic-wave/step-4-code-story.md`, "The review step of the Code
  story"). When the state file of `land` holds the Epic's last PR with code (`land --epic-story`; an owner's acceptance
  ticket does not count), an agent of the Orchestrator puts together the Epic's story, and the documents PR of that
  merge carries it as `<epic>/story.md` (in Silent mode it goes into the Workflow folder; `harness/skills/epic-wave/step-4-code-story.md`,
  "The epic story").
- "Masking" in "Project settings…" holds the Masking settings of the Project: the level on one slider (Off, Secrets,
  Secrets + contacts, All personal), a switch for each category over the level (Secrets, Finance, Contacts, Network,
  People, Identifiers, Own words), "Detect only", and the Project's own word list, one word a line. Moving the slider
  takes the new level's categories whole; a category switched back to what the level says keeps no override. Level,
  categories and mode are saved with Save in the field `masking` of the Project's settings. A Project without the field,
  new or connected before it, goes by «Secrets» in Mask mode; the
  field is written only once the person changes Masking, and a saved choice, Off included, stays. After a choice was
  lost with a damaged settings file, or with a field this version cannot read, messages of the Project wait for a Save here,
  which writes the field, changed or not. The word list
  is trimmed, without empty lines and repeats, and a word added here has at most 200 characters, the list 1,000 words. A longer
  word that «Always mask» put there is shown on one line, and stays until the person removes it. The list is never written to the settings file: Save sends it on its own
  channels `projects.masking.words.get` and `projects.masking.words.set` to the Masking store on this Machine, the file
  `masking/store.json` of worfy's data folder (0600). Both
  channels are `local`, so a Linked machine never reads the list; its screen says the list is edited on the Machine of the
  Project. A list that cannot be read shows why in place of the field, and Save of the other settings works as before. A list lost
  with a damaged file shows an empty field with the reason, and Save writes it as it stands, empty too: the messages of the
  Project wait for that.
  What these settings mask and what they do not: [Masking](masking.md).
- "Edit profile…" in "Project settings…" opens the Project's Profile in a form over the dialog. It has the fields of the
  Review step of "Add project" and those that step does not show: the title, the commands, the ticket path, spec, files
  section, done section and branch, the finish, `parallel`, the review and ticket lenses, the MCP servers, the skills
  allowed, the Merge section (`workflow.merge` as "Merged by", `workflow.ci` as "CI", a choice of `pr`, `batch` or
  "default", `workflow.ci_check` as "CI check", `workflow.ci_batch_run` as "Batch CI command" and `tickets.root` as
  "Tickets root", with the note "Agents cannot change these fields.": the Harness's guard refuses an agent's write of
  them and sends the owner here; `worktree.base`, closed to agents too, stays with the worktree fields), the model and effort of each Harness agent role (implementer, reviewer, scout and verifier; "default" is no
  value in the Profile, so the role has the one of its agent file), the GitHub account, the ADR folder, its status label,
  the feature pages, the glossary and the state file, the three languages, the attribution and the four worktree fields. The name, `mode` and the Workflow folder show as text: the
  mode and the folder are "Changed by moving the workflow files", and the move button sits under them ("Moving between
  the modes" above). The Gate registry entries and `rules.md` are not in the
  form. Every edit goes to the Harness, which checks it by the rules of the draft schema
  (`harness/profiles/draft.schema.json`); a refusal shows under its field and turns off Save. A cleared `verify` or ticket
  path is sent as an empty text, not as "none", so it is refused this way, as a ticket path without `NN` and an unknown
  finish are. Save writes the fields through `harness/bin/profile-set`,
  with a commit in the Harness home's git, and only while the Profile still has what the form read. If it changed in
  between, Save is refused with "The profile changed since you opened it", and the form shows the Profile as it is now.
  In a list, a comma inside brackets belongs to its item, and the items the Profile already had stay as they were while
  another is typed beside them.
  While the Profile is read again, after such a Save and after every move of the workflow files, all fields and buttons that
  change it are closed until the answer. When that read fails, the form stays as it was, unsaved edits too, with the reason above it;
  the next Save or move finds out by itself that the Profile changed, and reads it again.
  "Change account…" opens the GitHub account step of "Add project": it lists the accounts gh knows with their push
  access and marks the Profile's account while gh lists it. Loading the list changes nothing; only an account picked
  there sets the account and its finish, and Save waits while the accounts load. When they cannot be read, the step gives
  the reason and says "Nothing changes: the GitHub account and the finish stay as they are." The review lenses, the ticket lenses and the skills allowed
  stay absent when the Profile does not have them and they are left empty; one it has, emptied, is written as an empty
  list, which for the skills allowed means "none". "MCP servers" of a Profile without the list shows the default servers
  its Sessions get, `plugin_worfy_qmd` and `worfy-canvas`: left as it is, the list stays absent, a name typed after them
  is saved with them, and emptied, it is written as an empty list, "none". Under a list without one of the two a line says
  what new Sessions lack, and "Add to the list" puts the missing names into the field; only Save writes them. With
  unsaved edits a press beside the form does not close it, and Esc and Cancel ask "Close without saving your edits?":
  "Discard edits" closes the form, "Keep editing", Esc or a further edit goes back to it. Under "MCP servers" each name of the list shows its status in the Session of the Project
  on this Machine, its Orchestrator or a Session Node, whose rows reached this window last; a name that Session does not
  have shows none, and with no
  such Session, or for a Project of a Linked machine, nothing shows. A claude.ai connector the Session's popover may not
  list is allowed by typing its name into this list ([MCP servers of a Session](mcp-servers.md)). A Project of a Linked
  machine, or one shared read-only, shows the form without Save: a Profile is written only on its own machine.
- "Process gate queue" is there only when the Project's role in the cross-machine Gate queue is `serve`. It sends the template
  to the Orchestrator of the Project.
- "Remove from list" acts at once, without a question, unless a page of its [Browsers](browser.md) may hold unsaved
  changes, or its [Canvas](canvas.md) has changes that cannot be written to the disk (the next item). The Project leaves the list. If it was the active one, the first of
  the rest becomes active, or none. Its data folder stays, so a Project added again finds its settings there; only the pictures
  of its Cards and what worfy read of Jira are deleted. Its Orchestrator closes, and
  so do the shells of its [Terminals](terminal.md). Its other Sessions stay open and are masked on by the settings it had
  last ([Masking](masking.md)). The repository and the Harness Profile are not touched, so the Project's
  paths stay in the gate registry: connecting the same folder again, alone or as one repository of a folder above several,
  is refused with "already in the gate registry".
- While the Canvas cannot be written, "Remove from list" and "Remove project…" are refused with the reason, and the Project
  stays in the list. "Remove project…" asks for the write before anything closes and again right before
  `project-connect --remove`. A dialog, or the one of "Remove project…", then offers "Remove and lose the changes" and names
  the loss: everything changed on the Canvas since the last save. The Project added again opens with the Canvas as it was
  last saved. The dialog of "Remove project…" has "Try again" too. A change made while `project-connect` runs, which cannot be
  written either, leaves the Project in the list without its Profile, and "Remove from list" takes it out.
- When worfy cannot write its list of Projects either, as on a disk that refuses every file, no removal goes through, not even
  with the loss of the Canvas. The refusal gives the reason without a path, and the Project and its Canvas stay as they
  are. "Remove project…" finds this out last, so the reason says that the Harness removed the Profile already.
- "Remove project…" is there only on the rows of this Machine. It also takes the Project out of this Machine's Harness, so
  its folders can be connected again. A dialog asks first. It lists what goes: the Profile and its folder, the gate registry
  entries with their paths, the agents' marks in `runs/<profile>/`, the qmd collections the Profile names (one that another
  Profile names stays) and an empty default Workflow folder. It lists what stays: the repositories and every file in them,
  the tickets, spec, ADRs and state file in a Full mode repository, a Workflow folder the person chose, and worfy's settings
  of the Project. "Remove project" closes the Project's Orchestrator and its Sessions, those in a git worktree outside its
  folder too, stops worfy's watch of its tickets
  and documents, runs `project-connect --remove <profile>`, then takes the Project out of the list, and watches again
  whatever the answer. The watch stops because a Silent mode Workflow folder lies in the Profile folder, and Windows
  refuses to rename a folder while a watch holds a folder inside it. "Remove from list" in the same dialog does what the menu row of that name does.
  worfy deletes nothing itself, and the Harness never touches a repository.
- "Remove project…" on the row of the [Demo project](onboarding.md) of Getting started opens no such dialog: it runs the
  demo's own removal, the one of "Remove the demo project", which asks with a native dialog, also deletes the demo's
  folder and lets Getting started forget the demo. The section says "The demo project was removed." or the reason it was not.
- "Remove project…" refuses before anything closes, and removes nothing, when the default Workflow folder of a Silent
  mode Profile holds files or commits (the project's tickets): the dialog says so and offers "Show in Finder" for that
  folder, so the person moves the whole folder out of the Profile folder first. The same goes for the default Workflow folder
  a Project had earlier: "Move to Full mode…" leaves the git history of the tickets there. It also refuses a folder the Harness has no
  Profile for; a Profile in the old Harness folder `~/.claude/profiles/`, which `project-connect --remove` does not look in
  (moving the old Harness to the plugin comes first); a Profile with "no registry entry of this Profile", which has no path to free; and a repository
  listed on its own whose Profile also covers other repositories: removing that Profile would take them too. A refusal or
  a failure of `project-connect` keeps the Project in the list, and the dialog shows the script's words. When Windows
  refused to rename the Profile folder (EPERM or EBUSY), the dialog adds that a folder inside it is held open and that
  Terminals or programs working in it should be closed before trying again. Its "no profile"
  counts as done only when no registry entry of that Profile is left. Another listed Project inside the removed one's
  folder shares its Profile: its Orchestrator is held closed during the removal, and it stays in the list without a
  Profile, which the dialog and the notice after the removal say. A listed Project inside the folder that has a Profile
of its own (a repository registered on its own inside a monorepo) is not part of the removal: its Sessions stay open, those in its worktrees too,
its Orchestrator runs on, and neither the dialog nor the notice names it. qmd collections that stay (qmd not installed, or another
  Profile names them) are named in that notice, and so is the git copy of the main branch that qmd read (`~/.cache/qmd/<profile>-<branch>`,
  or the folder in `qmd.mirror.path`), which the Harness does not delete; a copy that another Project reads is not named, nor one whose readers cannot be told. Moving a Project between Full and Silent mode is not part of it.
- "Remove project…" also works when the Project's folder is not there: moved, deleted, or on a disk that is not connected.
  `bin/profile` cannot open such a folder, so worfy looks for its path in the gate registry of this Machine, by the rules
  `bin/profile` has: the nearest entry of the folder or above it, else the Profile over several repositories whose common
  folder it is. Links in the part of the path that still exists are followed, and letter case does not count where the folder
  that held the missing one ignores it (always on Windows). The dialog says that the folder is not there and that a disk that
  is not connected looks the same. The rest is as with a folder that is there: the same list, the same checks, a Workflow
  folder with tickets refused, nothing removed before "Remove project". Afterwards the folder can be connected at its new place
  under the same name. worfy refuses, and removes nothing, when no Profile or more than one has the path, when the nearest entry
  names no Profile, when the gate registry cannot be read, or when the Harness has no folder of that Profile; the dialog gives
  the reason. An entry inside the folder that is of another Profile, or of none, keeps it from being a common folder. A folder
  that is there but cannot be read is not a missing one: `bin/profile` is asked, and its failure is the refusal.
- "Remove project" removes only what the dialog showed: the Profile, its gate registry paths, and whether the folder was there.
  worfy compares them with what it finds now, first before anything closes and again right before `project-connect --remove`,
  after the Sessions have closed. When something differs, it refuses with the reason and removes nothing.

**A broken list.** A `projects.json` with broken JSON or the wrong shape is set aside, and the app starts with an empty list. A saved active
Project that is not in the list reads as no active Project.

#### On a Linked machine

With a linked computer the list is grouped by Machine: this one first, then the linked computers by name.

| State of the Machine | What its group shows |
|---|---|
| Online, sharing | `Online`, and its Projects |
| Online, read-only | `Online`, a `Read only` chip, and its Projects |
| Online, access off | `<name> doesn't share its Projects` |
| Not online, or its certificate changed | `Unavailable`, no Projects |

A window shows the Projects of one Machine, named in its address (`machine` and `project`):

- A click on a Project of another Machine loads the window again on that Machine.
- A click on another Project of the same Linked machine changes only what this window shows, without a reload.
- A click on a Project of this Machine makes it active here and brings the window back to this Machine.
- A Linked machine's adds and removes keep the active Project of the Machine it looks at, and `projects.select` is not open
  to it.
- The toolbar shows `<name> · <Machine> · <branch>`.

With full access a Linked machine may add and remove Projects there. It may not remove that Machine's active Project: "only
its own screen removes it". It may pause and resume a Project there too. With read-only access the write actions stay on screen, inactive, and the tooltip says
`<name> gives this Machine read-only access`. Switching stays active.

A Project marked local to its Machine, such as the Demo project, is not in the list a Linked machine gets. A call that names
it is refused.

### How it works

- **A Project is a folder with an id.** The id is `<folder name>-<first 8 hex of sha256(path)>`, and it also names the
  Project's data folder. The hash is of the root as git or the Harness spells it, so on Windows the `C:/…` spelling keeps ids
  stable, while the stored path is `C:\…`.
- **A list has a revision.** Every change raises it, and a client keeps the state with the highest revision, so a late answer
  does not roll the list back. An equal revision is taken, as it may carry a fresher branch. The revision counts from 0
  after each start of worfy, so the sidebar takes the first list of a Linked machine over a new connection, an answer or an
  event, at any revision; the highest one stays from there on.
- **A fresh renderer per Machine.** The modules of the renderer keep their state by Project id, and the same folder on two
  Machines has one id. So moving to another Machine reloads the window ([ADR-0053](../adr/0053-several-screens-on-one-project.md)).
- **A screen holds a Project.** While a screen of a Linked machine shows a Project with full access, the Project's Machine keeps
  its Orchestrator and documents open, as for its own active Project. A client that leaves lets go of everything it held.
  `projects.hold` is a `write` channel, so a read-only screen holds nothing
  ([ADR-0066](../adr/0066-read-only-access-for-a-linked-machine.md)).

### Implementation

**Modules.**

- `src/main/projects/store.ts`: `ProjectStore`, the list in `<data root>/projects.json`, the branch through `git`, and
  `onChange`, the event for "the active Project switched". `states()` gives the list for this Machine's windows and for a
  Linked machine.
- `src/main/projects/open.ts`: `openUnlessUnsaved`, the end of "Add project" and of "Create demo project": asks the pages
  of the active Project, then opens the new one or leaves that to the window.
- `src/main/projects/pause.ts`: the pause of a Project, read and written by `ProjectStore` (`paused`, `setPaused`);
  `src/renderer/shell/toolbar/ProjectPause.tsx`: its button. Who asks for it is in `src/main/agent/continuity.ts`,
  `src/main/agent/orchestrator-continue.ts`, `src/main/assistant/actions/closed-list.ts` and `src/main/autopilot/run.ts`.
- `src/main/projects/settings.ts`, `src/shared/projects/action-templates.ts`: the settings of a Project, its
  Integrations (`readProjectIntegrations`, `writeProjectIntegrations`) among them.
  `src/main/projects/review-offer.ts`: the team reviewer offer after an add, the reminder to update it (`refreshDue`), and
  the state and "Delete" of "Team reviewer"; `src/renderer/projects/review-offer.ts`: their toasts, the reminder asked on
  each activation through `followActiveProject` (`src/renderer/projects/useProjects.ts`). `ActionLauncher.buildTeamReviewer` (`src/main/actions/launch.ts`)
  starts the generator's Session. `privateSkillsFolder` (`src/main/vendors/claude/query.ts`) gives the reviewer's folder to
  a Session, read with `readProfileFolder` (`src/main/workflow/profile.ts`).
  `src/main/projects/holds.ts`: `ProjectHolds`. `src/main/ipc/linked.ts`: `linked.open` turns a window's choice into a hold.
- `src/main/ipc/projects.ts`, `src/shared/ipc/projects.ts`: the channels and their access. `projects.select` is `local`,
  `projects.pickFolder` is `desktop`, and `projects.list`, `projects.remove`, `projects.add` and `projects.hold` are `project`.
  So is `projects.pause`, a `write` one: a Linked machine with full access pauses and resumes, one with read-only access does not.
  So are the two channels of a Project's Vendor account: `projects.accounts.choices` (`read`: the Machine's accounts by
  label, never who they are signed in as) and `projects.accounts.set` (`write`: a Linked machine with full access changes
  the account as the Machine does). Adding an account and signing in to one stay `local`, in Settings → Vendors.
  `projects.removal.preview`, `projects.removeProject` and `projects.removal.reveal` ("Remove project…") are `local`: a
  Linked machine never removes a Project from this Machine's Harness.
- `src/main/projects/accounts.ts`: `ProjectAccounts`, the change of a Project's Vendor account, and
  `bindProjectsToFirstAccount` with `addMachineVendorAccount`, the binding to the first account, which `vendors.addAccount`
  (`src/main/ipc/vendors.ts`) runs after each add; `projectsUsingAccount`, the Projects Remove of an account names.
  `src/main/ipc/project-accounts.ts`: its channels, the names of the running Sessions and their queues, which
  `src/main/agent/returned-queue.ts` takes out for the window. `projects.accounts.set` answers `stopped` with the messages
  before the Sessions have ended; the window calls it again, and that call waits for them and writes the account.
  `src/renderer/projects/ProjectAccount.tsx`: the account step of "Add project" and the field of Project settings.
- `src/main/projects/remove.ts`: "Remove project…", its preview, the checks before it and the order of its steps;
  `src/main/projects/missing-folder.ts`: the Profile of a folder that is not there, by its path in the gate registry;
  `src/renderer/projects/RemoveProject.tsx`: its dialog; `src/renderer/projects/RemoveUnsaved.tsx`: the question of
  "Remove from list" while the Canvas cannot be written.
- `src/main/agent/app-orchestrators.ts`: follows `onChange` and the holds, and closes the Orchestrator of a removed Project.
- `src/renderer/projects/useProjects.ts`: the renderer's copy, `openProject` as the one way to open a Project, `groupProjects`
  for the Machines, and `useReadOnly`.
- `src/renderer/shell/sidebar/ProjectsSection.tsx`: the section, the menu, and its windows, which the shell draws.
  `src/renderer/shell/ProjectSettings.tsx`: the settings dialog and its tabs General and Integrations.
  `src/renderer/projects/read-only.ts`: how an inactive write action looks.
- `src/renderer/projects/EditProfile.tsx`: "Edit profile". `src/renderer/projects/ProfileFields.tsx` and
  `src/renderer/projects/profile-fields.ts`: the fields it shares with the Review step of "Add project".
  `src/main/ipc/profile-edit.ts`, `src/shared/ipc/profile-edit.ts`: `profileEdit.read`, `profileEdit.check` and
  `profileEdit.write`, over `bin/profile-set --field`: the read and the check are `project` read channels, the write is
  `local`, as `pipeline.write`, so a Linked machine reads a Profile and never writes it. `profileEdit.move`, also `local`,
  checks the Sessions and the unsaved edits of the Epic overview, runs `bin/profile-set --move` and says when the main
  branch lacks the commit; `src/renderer/projects/MoveWorkflow.tsx` is its button and confirmation.
  `harness/lib/workflow-move.cjs`: the plan, the checks, the copy, the commits and the rollback of a move.
- `src/renderer/palette/commands.ts`: "Switch to project". `src/renderer/pipeline/open.ts`,
  `src/renderer/canvas/overlays/NotificationTarget.tsx`: the other routes to `openProject`.
- `src/renderer/projects/leave-question.ts`: whether a switch, a move to another Machine or a removal may close the pages of
  the Project's Browsers; `src/renderer/projects/LeaveQuestion.tsx`: its question.

**Data flow of a switch.** `openProject` asks `browser.leaving` first when the Project on screen has a Live Browser, then calls
`projects.select` on this Machine. `ProjectStore.select` commits, and its
listeners run: `projects.changed` goes to every client, `src/main/ipc/docs.ts` moves the kept documents, and the Orchestrator of
the new Project opens. The renderer takes the answer through `acceptProjectsState`. For a Project the window opens for the
first time it holds the change (`src/renderer/projects/switch-hold.ts`, `HOLD_MS` in `hold-limit.ts`) while `ProjectPreparer.tsx` reads the
parts, and shows the sign of it after `SIGN_MS`. `openProject` resolves once the Project is on screen, or to null when it gave
way to another pick, or the user stays with unsaved changes: its callers then open nothing and say nothing. A window on a Linked machine holds nothing.

**What the window keeps of a Project it left.** `src/renderer/kept-copies.ts` is the one rule for the copies of the workflow
model, the Pipeline, the Sessions, the Results and the last transcript: the subscription in main closes with the last view,
the copy stays while the Project is in the list, marked `unconfirmed` until the read of the next visit answers. An action
asks `src/renderer/projects/confirmed.ts` whether it waits. The Layout stays in `useLayout.ts`, and with it the Orchestrator's
Node, by which the conversation shows before main has opened the Orchestrator.

**Main tests.**

- `test/contract/projects.test.ts`: add, select, remove, persistence, settings, the untouched repository, `projects.browse`,
  calls from a Linked machine, Projects local to a Machine, and the team reviewer: the offer by the probe's answer,
  `humanReview.offer`, the state and "Delete", and the reminder to update it once in 30 days with "Update".
- `test/e2e/projects.spec.ts`: add, switch, settings, restart and remove in the built app, a broken `projects.json`, and the
  team reviewer offer with "Later" and "Build".
- `test/unit/kept-copies.test.tsx`: the rule of the kept copies in each store. `test/unit/project-return.test.tsx`: the first
  frame of a return. `test/unit/unconfirmed-copy.test.tsx`: what waits for the fresh read. `test/unit/switch-hold.test.tsx`:
  the hold of a first opening, its sign, and an opening that gave way. `test/e2e/project-switch.spec.ts`: the times and the steps of a switch in the built app.
- `test/unit/use-projects.test.tsx`: revisions, the groups by Machine, windows on a Linked machine.
- `test/unit/edit-profile.test.tsx`: the form's values, a refusal under its field, a refused fingerprint, the account step.
  `test/contract/profile-edit.test.ts`: the channels over the real `bin/profile-set` and over a stand-in of it; a
  Profile that still has `verification.paths` opens and saves.
  `test/e2e/edit-profile.spec.ts`: the form in the built app. `harness/bin/tests/profile-set.test.sh`: `--field` of any field.
  `test/contract/profile-move.test.ts`: `profileEdit.move` over the real `bin/profile-set --move` in both directions, a
  Session at work, the refusals and the rollback. `harness/bin/tests/profile-set-move.test.sh`: `--move` itself, with
  each refusal and a failure at every step; `profile-set-move-{recover,copies,person,system-files,refuse}.test.sh` beside it: a
  move cut off half-way and what the next one does.
- `test/contract/projects-remove.test.ts`: "Remove project…" over the real `bin/profile` and `bin/project-connect` in a
  temporary Harness home: what goes, what stays, the refusals, a folder that is not there, and the same folders connected again; with the real
  Tickets and documents hubs, the removal of a watched Silent Project under a Harness that refuses as Windows does
  while a watch holds the Workflow folder. `test/unit/remove-project.test.tsx`: its dialog. `test/e2e/projects-connect.spec.ts`: connect, remove, connect again in
  the built app. `harness/bin/tests/project-connect.test.sh`: `--remove`, then the same paths connected again.
- `test/contract/projects.test.ts`: the file of the pause. `test/unit/project-pause.test.tsx`: its button, the chip and the
  words of a held wait. `test/contract/app-orchestrators-pause.test.ts`: the pause reaches what worfy starts.
- `test/contract/projects-hold.test.ts`, `test/unit/project-holds.test.ts`: holds. `test/contract/link-access.test.ts`,
  `test/unit/link-access.test.ts`: what a Linked machine may call.

## ADRs and HANDOFF

### Behaviour

Both are read-only views: worfy has no control that edits these files. **HANDOFF** is one file, `HANDOFF.md`, at the root of
the Workflow folder. **ADRs** are the files `docs/adr/NNNN-*.md` there: four digits and a dash, directly in that folder, so a
`README.md` next to them is not an ADR. In Full mode the Workflow folder is the Project root, and in Silent mode the Project's
files of the same name in the repository are not read. These two places are fixed: worfy does not read `docs.handoff.path` or
`docs.adr_dir` of the Profile.

**The HANDOFF Node.** It shows the text rendered as markdown, with the header `HANDOFF` and `HANDOFF.md`. Its default size is
360 by 320 pixels, and it resizes down to 240 by 120. HANDOFF and the ADRs
are read where the Tickets are ([Workflow](workflow.md)). In Full mode with git that is the main branch, so an edit in the folder
shows once it is in main. Otherwise it is the folder, and an edit by hand or by an agent is on the Node within a second.

| Situation | The Node |
|---|---|
| A Project is seen with `HANDOFF.md` for the first time | Created locked, at the top-left spot of the plane if that is free, otherwise under every Node |
| Locked | It moves and resizes, and it cannot be removed. Delete does not apply to it |
| The file goes away | Hidden, and marked as hidden by main |
| The file comes back | Shown again |
| Hidden through the canvas tools while the file exists | Stays hidden |
| Shown by someone while the file is gone | The body says "The Project has no HANDOFF.md" |
| The documents could not be opened, or the text of a listed file could not be read | The body says "HANDOFF.md could not be read:" and the reason |

The text can be selected. The wheel moves the Canvas until the Node is clicked, and then it scrolls the text. Find searches
the text of HANDOFF.

**The ADR section.** It is in the sidebar's rail after the Epics, with the count of ADRs in its header. It follows the sidebar's
Project switcher. Under one Project it shows that Project's ADRs. Under "All Projects" it shows the open Project's ADRs
first, then those of every other Project of the window's Machine that has ADRs, each under its name; the other Projects'
lists are read each time the section comes into the panel. A click on an ADR of another Project opens that Project, then
the ADR. A row shows the number, the
title and the status, sorted by number. The title is the first `# ` heading, or the file name without one. The status is
what follows the status label, without the final dot, looked for in the first 20 lines. The label is `docs.adr_status_label`
of the Profile, or `Status` without one; the old `Статус` is read as well. A file without such a line has no status.

Without ADRs the section says "No ADRs in docs/adr/". A file added or removed changes the list without a reload.

**The ADR panel.** A click on a row opens the ADR over the Canvas on the right, at most 680 pixels wide, with the number, the
title and the status in its header. Esc or Close closes it, but not the Esc that closes a menu or a list. An Esc pressed
in the message field of the chat beside it closes
the panel and leaves the turn running. A change of the file shows in the open panel, an ADR that is gone
hides it until the file is back, and another Project does not show it. "Go to" of the Command palette lists every ADR by title and finds it by
number too (`12`, `0012`, `adr 0012`). A collapsed sidebar carries such a request out at once. With the sidebar
hidden in focus mode, it waits until the sidebar is shown and is carried out once.

**"Open in Editor"** hands the file to the app the system assigns to it. It goes by the path relative to the Project root.
When the file does not open, a toast says why: `Could not open the file: …`.

**The text of both.** One markdown renderer, with tables, task lists and strikethrough. Raw HTML is shown as text and never
runs. Images are not loaded: the alt text is shown. `http://` and `https://` links open in the default browser, never in the
window, and a relative link opens a file of the Project in the default editor. An absolute path opens the same way when it lies inside the Project, one of its
worktrees, the Workflow folder or the Tickets root; elsewhere it opens nothing. A link to a file that is not a document asks first: open it, show it in the file
manager or cancel. Any other link (`javascript:`, `file:`, `data:`, `mailto:`) is text and opens nothing. A place
after the file, as agents write it (`lib/store.ts:42`, `store.ts:42:7`, `C:\repo\store.ts:42-50`), is left out: the file opens at its start. In the chat of a
Session that runs in a worktree a relative link opens the file of the worktree, and the one of the Project root when the worktree
has none. A link that did not open says why next to itself.

**Links in the text.** A bare `http://`, `https://` or `www.` address is a link too; punctuation and a closing quote or
guillemet after it (`).`, `»`, `”`, `…`) stay outside the link, and an address inside a code span or a code block is not a
link. A link stands out from the text: the link / accent colour (`#0062CC` light, `#C8F25A` dark), medium weight, a thin
underline at 45 % of that colour that turns solid under the pointer and on keyboard focus, and the shared accent focus ring.
The same renderer draws Claude's answers in the Session view, so their links look and open the same way. A Session Node on
the Canvas shows its last answer as plain monospaced text (`<pre>`): no markdown and no links.

**Limits.** A file over 1 MiB is refused and read as absent: an ADR leaves the list, and a `HANDOFF.md` of that size hides the
Node. A file that cannot be read is left out the same way. A symbolic link counts only when it leads to HANDOFF or an ADR of
the same root.

**Silent mode: file links look in the Project root.** "Open in Editor" and the relative links of HANDOFF and of an ADR resolve
against the Project root, not against the Workflow folder. With a Workflow folder outside the root the file is usually not
there: nothing opens, and the error goes only to the console. If the repository has a file at that path, that file opens. A
Project over several repositories with the default Workflow folder is not affected, because there the two folders are one.

**When the folder goes away.** The documents read as gone: the Node hides and the ADR list empties. On macOS they come back
when a folder with that path is back. A folder above the root removed or renamed gives no event on macOS, and the documents
stay as they were read.

**When the Project folder comes later.** The documents have no search of their own for a Project folder that is not there. The
watcher of the Project's Tickets finds it, at the start or after it went away
([When the Harness gives no answer](#full-mode-and-silent-mode)), and then the watch of the documents is closed and made
anew, where the mode has them. A Silent mode Project's Workflow folder is looked for in the same way, every 2 seconds.
While the documents have not been read, the HANDOFF Node stays as it was, and the views say "could not be read" with
`the folder <path> is not there`.

#### Windows

- A UNC or device path outside the root is refused by its text. A link on the way to a document that leads to a share is
  treated as outside the Project, and such a document is left out of the list. Asking about it would make Windows hand that host
  the user's credentials. A Project that is itself on a share reads its documents there.
- When the root is removed, the watch closes at the first event that names the root, and the root is looked for every 2 seconds.

#### On a Linked machine

The `docs.*` channels are `read`, so a Linked machine with read-only access sees the documents too. The watch runs on the
Project's Machine. "Open in Editor" and file links show `File is on <Machine>` instead of opening anything, and an `http://` or
`https://` link opens on the Machine where it was clicked.

### How it works

- **Read-only by construction** ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md),
  [ADR-0005](../adr/0005-worfy-own-state-inventory.md)). `docs.read` hands out only these files: a path is resolved with its
  symbolic links, and must then be `HANDOFF.md` at the root or an ADR directly in `docs/adr` of the same root. The text of
  HANDOFF is never copied into the Layout.
- **One watch per Project.** One watch of the root is shared by everyone who opened the documents, and it stops when the last
  one leaves. It is an `fs.watch` of the root itself, not recursive, plus a recursive one of each folder at the top the
  documents live in: `docs`, and `product` for a Silent mode Project. Nothing else below the root is watched, so the writes of
  `pnpm install`, git, a build or an agent in `node_modules`, `.git`, `out` or `src` never reach the main thread. On Windows one
  event still comes when an entry is made directly in such a folder (its write time changes), and it is dropped at once.
  `node_modules`, `.git` and `out` are never watched at all. Such a folder that appears at the top later gets its watch at once. Events for
  other paths are dropped by name before any read. A read runs 50 ms after the last event, and a state goes out only when
  something changed. The event stream starts a moment after the watch is made, so reads at 100, 400 and 1000 ms pick up what
  changed in that moment; a documents folder that appears later is read again at the same times.
- **The same watch follows Product Session topics** ([ADR-0101](../adr/0101-product-session-folder-and-mind-map.md)):
  `docs/product/<topic>/` in Full mode, `<Workflow folder>/product/<topic>/` in Silent mode. A change of a topic's files reads
  that topic 50 ms after its last event and sends `product.changed` with the topic as it reads now, or `null` when its folder
  is gone, to the windows that have the Project's documents open. HANDOFF and the ADRs are not read again for it, and
  `docs.changed` does not go out. The reads of one topic run one at a time, so the last event carries the last content.
  `product.topic` reads a topic on demand in the same turn. A change of the Product Session folder itself, or of the root,
  reads again the topics already known; `critic/` and names that are not topic names are dropped.
- **A version per file.** The state carries a hash of each file, not its text. A view reads the text through `docs.read` when
  the hash changes and keeps the old text on screen until the new one is in.
- **main keeps the active Project's documents open itself,** so the HANDOFF Node follows the file with the sidebar collapsed or hidden too. It
  does the same for a Project held by a screen of a Linked machine.
- **A hide has an owner.** The mark `missing` tells main's own hide from anyone else's, so main undoes only its own.

### Implementation

**Modules.**

- `src/main/docs/watch.ts`: `resolveDocPath`, `readDoc`, `parseAdr`, `readDocs`, then `DocsWatcher` for one root and `DocsHub`
  for one watcher per Project. `DOC_SIZE_MAX`, `SETTLE_READS_MS` and `ROOT_RETRY_MS` are the numbers above.
- `src/main/ipc/docs.ts`: the channels, `docsSource`, which picks the root by the mode, `syncHandoffNode`, the documents kept
  for the active and the held Projects, and `followFolder`, which opens them anew when `onProjectFolder` of
  `src/main/workflow/watch.ts` says that the folder is there.
- `src/main/watch-gone.ts`, `src/main/remote-links.ts`: a root that is gone, and links that lead to a share.
- `src/shared/ipc/docs.ts`: the channels and the names and sizes of the files and the Node.
  `src/shared/workflow/doc-headings.ts`: the status label. `src/main/layout/place.ts`: the place of a new Node.
- `src/renderer/docs/useDocs.ts`: `useDocs`, one shared copy per Project, and `useDocText`.
- `src/shared/ipc/product.ts`, `src/main/ipc/product.ts`: `product.topic`, `product.changed` and `product.share` (the share of
  accepted advice, [sessions](sessions.md)).
  `src/renderer/product/useMindMap.ts`: one topic kept current; it holds the Project's documents open through `useDocs`.
- `src/renderer/canvas/nodes/HandoffNode.tsx`: the Node. `src/renderer/shell/sidebar/AdrSection.tsx`: the section and the panel.
- `src/renderer/markdown/Markdown.tsx`, `src/renderer/markdown/links.ts`, `src/renderer/markdown/autolink-edges.ts`,
  `src/renderer/markdown/markdown.css`: the renderer, what a link leads to, where a bare address ends and how a link looks.
- `src/main/ipc/shell.ts`: `shell.openInEditor` and `shell.openExternal` (`http:` and `https:` only). `src/renderer/machines/useFileElsewhere.ts`: `File is on <Machine>`.
- `src/renderer/palette/commands.ts`: "Go to" an ADR. `src/renderer/find/search-index.ts`: Find in HANDOFF.

**Data flow.** The first user in the renderer calls `docs.open`. `docsSource` asks the layout for the root, and `DocsHub.open`
starts the watcher and answers with the state. Each change sends `docs.changed` to the subscribers and passes through
`syncHandoffNode`, which applies Layout operations. A view with a new version calls `docs.read`.

**Main tests.**

- `test/contract/docs.test.ts`: `docs.read` and its refusals, `docs.open`, the HANDOFF Node and its hides, a Silent Project, the
  status label, nothing written.
- `test/e2e/handoff.spec.ts`: the Node, an edit within a second, the ADR list and panel in the built app, and the repository
  untouched.
- `test/unit/adr-section.test.tsx`: palette requests, "Open in Editor", and the window on a Linked machine.
- `test/contract/docs-watch-root.test.ts`, `test/unit/docs-watch-root-gone.test.ts`: a root that is removed and comes back;
  the unit file also holds the watch of the root and its folders under Windows paths.
- `test/contract/docs-folder-later.test.ts`: a Project folder, or a Workflow folder, that comes after worfy started or comes
  back; no watch and no timer left.
- `test/contract/docs-watch-ignored.test.ts`: 10 000 files written into `node_modules`, `.git` and `out` give no event in
  JavaScript, and a documents folder that appears later is followed.
- `test/contract/product-watch.test.ts`: Product Session topics followed in both modes, two quick writes, the Product Session
  folder removed whole.
- `test/unit/docs-remote-links.test.ts`: the rules for shares, under Windows paths on any system.

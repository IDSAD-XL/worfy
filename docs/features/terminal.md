# Terminal

Two Features. **Terminal** is a Node with the user's interactive shell. **Terminal AI** is help from a Claude model
in the input line of that shell. Terms are explained in [Concepts](concepts.md).

## Terminal

### Behaviour

A Terminal is a Node on the Canvas with a real shell in it. It is for the user: agents do not use it.

**Creating and closing.** "New terminal" in the Canvas context menu creates the Node. Its default size is 560 by 340
pixels. The shell starts in the root folder of the Project, on macOS with the environment of the user's login shell. The
user cannot choose another folder for the start, and each Node has exactly one shell. The close button in the header, or
any other way the Node leaves the Canvas, ends the shell. A locked Node has no close button.

**The question before a close.** The close button closes a Terminal at an empty prompt at once. While a command runs in
it, a window opens first: "Close this Terminal?", with the command and the buttons "Keep it" and "Close terminal". The
focus is on "Keep it", and Esc keeps the Terminal too. The same window comes before the other gestures of the user that
end the shell: Delete or the Delete button on a selection with a Terminal, the ⌘Z that would take a new
Terminal off the Canvas, and the ⇧⌘Z that would close or delete one again. For a selection "Keep them" keeps all of it.
After "Keep it" the step stays in the history: the next ⌘Z asks again, and the presses of ⌘Z made before the answer are
dropped.

- A command counts wherever the line has it: in a function, a loop, a pipeline or `$(...)`; only a program inside
  `$(...)` in bash that takes the keys itself, as `$(vim)` or `$(fzf)`, is not seen. An editor that a key
  opened at the prompt counts too.
- A command in the background counts: a job started with `&` or stopped with Ctrl+Z. In zsh a job let go with `&!` or
  `disown` does not. Helpers that the startup files or a prompt theme started do not count either, also when a line was
  typed before zsh had read its startup files.
- In zsh the window shows the line as it was typed. In other shells it shows the command of the process. A zsh line that
  starts with a space is not shown, also as a job in the background: the window says only that a command is running.
- After `exec zsh` the new shell runs without worfy's script, and worfy treats it as any other shell. The helpers of its
  startup files do not count when `exec zsh` was the whole line. After an alias, a line with a second command or an `exec`
  in bash, worfy cannot tell a helper of the new zsh from a job of the user, and asks.
- When worfy cannot tell, or main does not answer within 1 second, the window says "A command may be running."
- Two Terminals closed one right after the other do not disturb each other: an empty one closes, and the questions of two
  busy ones come one after the other.
- While the window is open, worfy looks again every 2 seconds. When the command has ended, the window says so, and both
  buttons still work. When the Terminal is closed on another screen, the window goes away.
- What a shell other than zsh does by itself, without a process, is not seen: `read` in bash, a cmdlet in PowerShell.

worfy does not ask when the Project is removed, when the last window that opened the shell goes away and when worfy quits.
The Assistant cannot end a shell in which a command runs or may run: its call to remove, delete or close such a Terminal
is refused with the reason.

**Which shell.** On macOS it is `$SHELL -l`, or `/bin/zsh -l` when the variable is not set. The header shows the name
of the shell file, for example `zsh`.

**The shell lives longer than its view.** The shell keeps running when the Node scrolls out of sight, when the Canvas
hides behind the Session view and when the window reloads. The next view redraws the output that main kept: the last
256 KB, at the sizes of the terminal it came at. A program that printed more, such as an editor open for a day, keeps its
modes there: the alternate screen, bracketed paste, the mouse, the arrow keys, the shape of the cursor. The view itself
keeps 5000 lines of scrollback.

The shell ends in these cases:

- The Node leaves the Layout, by any route.
- The Project leaves the list.
- The last window or connection that opened the shell goes away.
- worfy quits. Quitting waits until every shell has exited, for at most 3 seconds. When a shell hangs and the servers of the
  [Integrations](integrations.md) take longer than that too, the shell is waited for once more: up to 7 seconds in all.

After worfy restarts, the Node starts a new shell in the same folder. The old output is gone.

**States.** The header shows these states:

- A shell that is starting or running shows no exit mark.
- A shell that exited on its own stays exited, also across a reload. The header shows `exit <code>` and a Restart
  button, and the last output stays on the screen. Nothing starts a new shell until the user presses Restart.
- A shell that could not start shows "The terminal could not start" with the reason and the Restart button.

**One shell on several screens.** Several windows, and a Linked machine with write access, can open the same shell.
Each of them gets all the output and may type. The shell has one size: the size of the screen that typed or clicked
in it last. Resizing a view on another screen only remembers that size until that screen types or clicks. Restart on
one screen starts the new shell for all of them.

Focus mode shows the same shell in a second view of the same window. The view mounted last sets the size, also of a shell
that Restart starts, and leaving focus mode gives the shell back the size of the Canvas Node.

A Linked machine with read-only access does not get the Terminal at all. A stand-in in the Node says that the output
is not shared with it. It cannot start the shell, and the output does not leave the Machine.

**Input and the Canvas.** Terminal size is limited to 20–500 columns and 5–300 rows. A mouse selection lands on the
right characters at any Canvas zoom, and a drag that began in one Terminal stays in it. The wheel over a Terminal
moves the Canvas until the Node is active, that is, clicked and still selected. In an active Terminal the wheel goes
to xterm.js, the terminal emulator in the view. A pinch and ⌘ + wheel always zoom the Canvas. Esc inside a Terminal
belongs to the shell and does not deselect the Node.

**A long paste.** A paste of more than 1,000,000 characters goes to the shell in several pieces, in order, and what is
typed after it goes after it. When main refuses a part of it, a toast says that not all of the input was sent, and why. The
same holds for a Snippet terminal.

Colours follow the light or dark appearance of the system, without a new terminal.

**A typed command.** The First run checks can open a Terminal with `gh auth login` for the GitHub sign-in. main types
the command into the new shell after its first output, or after one second of silence. Only commands from a fixed list
are accepted, the list has this one command, and attaching to a shell that already runs types nothing.

#### Windows

- The shell is PowerShell: `pwsh.exe` from the Path, including an MSIX install, otherwise Windows PowerShell. `cmd.exe`
  is never used, and `$SHELL` is not read.
- No login shell is read, because Windows has none. The shell starts with an environment built from the variables of the
  Windows session and the registry.
- "Project settings…" has a "Terminal shell" field with PowerShell and Git Bash. The choice applies to the next shell:
  Restart, or a new Node. When Git Bash is not found, the field says so and PowerShell starts. Settings that cannot be
  read also give PowerShell.
- Inside a Terminal, worfy's shortcuts with Ctrl do not match, so Ctrl+K, Ctrl+F and Ctrl+C reach the shell. The exception
  is zooming the Canvas: Ctrl+= and Ctrl+- still zoom, or do nothing in a tile of focus mode, and only Ctrl+\_ stays with the shell. On macOS nothing is given up,
  because worfy's shortcuts use ⌘.
- Ctrl+V, too, reaches the shell. PowerShell pastes on it by itself; bash takes it as "the next key literally" and pastes
  nothing.
- Closing a Node ends every process under the shell, including one started with `Start-Process` and one two levels down,
  and then the shell. Git Bash gets SIGHUP first, so bash writes its history. In worfy Git Bash also appends its history
  after every command (`history -a` in `PROMPT_COMMAND`), so a close whose signal comes too late loses only a command
  still running. A `PROMPT_COMMAND` in the environment is kept; one set by your `.bashrc` replaces worfy's, and a command
  your `.bashrc` adds after worfy's reads its `$?`, not the `$?` of your last command.
- Quitting worfy waits for at most 6 seconds.
- Output that arrives after a shell exited is dropped. On macOS it is kept and shown.

### How it works

- **main owns the shell, a view only draws it.** This is why the shell survives a remount, and why several screens can
  show one shell ([ADR-0053](../adr/0053-several-screens-on-one-project.md)). For a Terminal the renderer names a Project
  and a Node, never a folder or a program: main starts its shell only for a Node of kind `terminal` in the Layout of that
  Project. The one exception is Run on a command block (Snippet terminals, below): there the window gives the text to run,
  and still no folder and no shell.
- **Output has a running length.** Each chunk carries `end`, the length of all output so far. The answer to an open
  carries the `end` of its replay, so a view drops what it already has.
- **An exit names its shell by pid.** A view that hears of an exit or a new shell before the answer to its open compares the
  pid with that of the answer, so it never shows a shell that has ended as running. A Linked machine with an older worfy
  sends no pid; there the answer decides.
- **The modes of a program outlive the kept output.** main reads the part of the output it drops, once, and remembers the
  modes set in it. A replay begins with the sequences that set them. Colours, the character set and the scrolling region in
  force at that place are not remembered.
- **The environment** is the same as for Sessions, on macOS that of the login shell
  ([ADR-0007](../adr/0007-claude-code-launch-environment.md)), plus `TERM`, `COLORTERM`, `TERM_PROGRAM=worfy` and `PWD`, on
  macOS `LANG` when it is not set, and for Git Bash on Windows `PROMPT_COMMAND`.
- **A program's questions to its terminal are answered once.** Programs ask the terminal for the cursor position, the
  device attributes, a mode or a setting, and wait. A view is not always mounted, and two views would answer twice. So
  main follows the output on its own headless screen and answers these itself. The same answers from a view are dropped.
  A colour query stays with the views, because the answer depends on their theme: main passes the first answer, and with
  no view mounted such a query gets none.
- **A flood of output cannot stall main.** The headless screens parse in worker threads. When a screen falls too far
  behind, main pauses that shell's output until the screen catches up.
- **Shell integration, for zsh only.** A zsh started for a Terminal Node gets `ZDOTDIR` pointing at a temporary folder of
  worfy. The files there read the user's own startup files, unchanged, and then load worfy's script. The script prints
  OSC 633 sequences, the format of VS Code's shell integration, which say where the prompt is, which command runs, in
  which folder and how it ended. Unlike VS Code, every sequence carries a nonce that programs in the shell do not know, so
  they cannot forge the end of a command. A command that starts with a space or a tab gets no command text, for none of its
  lines and also with `setopt hist_reduce_blanks`, which cuts that blank from the history. worfy's script is read with aliases
  off, so global aliases of the user stay out of it, except in its few command substitutions, which zsh parses as they run. The
  history stays in the user's file, and a zsh started inside the Terminal runs without worfy. Other shells run without any
  integration.
- **Whether a command runs.** Only main can tell. For a zsh with the integration, OSC 633 says which command runs, and at
  each prompt where the jobs changed the script adds the pids of its background and stopped jobs (`P;Jobs`); main checks
  in one `ps` list that one of them is still under the shell, and that no other program holds the terminal. For another
  shell, for a zsh that has not shown its first prompt, and after `exec`, the `ps` list alone answers. A process group
  other than the shell's in the foreground of the terminal is a running command. A child in the shell's own group is the
  command of `$(...)`, unless the terminal is in the mode of a line editor (`stty` says `-icanon`): then the shell is at its
  prompt, and the child is a helper. A child in a group of its own is a command in the background, unless it is older than
  the first line typed into the Terminal: then the startup files started it. In a zsh with the integration the jobs of the
  first prompt are of the startup files too, whenever they started: zsh reads no line before it. After a line that is only
  `exec …` the first line counts anew, unless another line was sent right after it; the jobs that zsh had before the `exec`
  still count. The window waits 1 second for the answer.

#### Windows

A shell runs on the console of the node-pty package and not on the console of the system
([ADR-0063](../adr/0063-windows-shells-run-on-the-node-pty-console.md)). That console asks for the device attributes
when a shell starts. main answers once and takes the request out of the output, before it is kept or sent to a screen.
Because PowerShell draws its line at absolute positions after a resize, a new view writes the kept output with the
resizes in their places. Windows has no process groups and no SIGHUP, so a close runs a helper that ends what is under
the shell, then closes the pseudo-console. If the shell has not reported its exit within 5 seconds, the Terminal is closed
without it. Why PowerShell is the default: [ADR-0054](../adr/0054-full-windows-port.md).

To tell whether a command runs, a helper lists the processes. For PowerShell a living child of the shell other than
`conhost.exe` is a command. For Git Bash the helper runs `ps.exe` of the same Git, because the parent Windows names for a
program of Git is often gone. A helper that takes longer than 1 second leads to the question "A command may be running."

Windows has no login shell to ask for the environment, so worfy builds it the way a new sign-in does: the persistent variables
of the machine and the user from the registry, on top of a short list of variables that Windows sets for the session
([ADR-0057](../adr/0057-agent-environment-on-windows.md)). Nothing else of the process that started worfy reaches the shell,
with one exception: when the registry cannot be read, for example because a policy forbids `powershell.exe`, the shell gets
only those session variables, the `Path` of worfy's process and, when Git Bash is found, `CLAUDE_CODE_GIT_BASH_PATH`, the
variable through which Claude Code gets Git Bash for its Bash tool.

#### Closing a Terminal

Closing a Terminal Node on Windows ends every process that is below the shell in the process tree at that moment, not
only the shell. worfy first ends each process below the shell (`Stop-Process -Force`), then closes the pseudo-console,
which ends the shell and what is on its console. That includes programs with a window of their own started from the
Terminal, an editor for example: they are ended at once and get no request to close, so what was not saved in them is
lost. The question before a close is asked only while a command runs ([Behaviour](#behaviour)). The tree is walked from the shell down through parents that are
still running: a program whose parent has already exited, one started through a launcher or `cmd /c start` for example,
is not found and stays, unless it is on the console of the shell.

The same happens when the Node leaves the Layout by any other route, when its Project is removed from worfy, when the
last window or Linked machine that opened the Terminal goes away, and when worfy quits. A program worfy cannot end, an
elevated one for example, stays, and its pid goes to the log. The step that ends the processes below the shell has a
limit of 3 seconds, and 4.5 seconds for Git Bash, which first gets a hangup signal and 1.5 seconds to exit; when it
fails or reaches its limit, the processes it had not ended stay. When no process has the pid of the shell any more, or
the one that has it was created later than the shell worfy started, worfy ends nothing below it. In each of these cases
the pseudo-console is still closed.

On macOS closing a Terminal sends SIGHUP to the shell and its process group, and SIGKILL a second later when the shell
has not exited by then.

### Implementation

| What | Where |
|---|---|
| The IPC contract of the `terminal` domain | `src/shared/ipc/terminal.ts` |
| Handlers, and what ends a shell (Layout, Projects, quit) | `src/main/ipc/terminal.ts` |
| Snippet terminals: run, stop, close, the limit of five | `src/main/terminal/snippets.ts`, `src/renderer/session/SnippetTerminal.tsx` |
| The registry of shells: start, subscribers, size, close | `src/main/terminal/pty.ts` |
| The environment, shared with Sessions | `src/main/agent/env.ts` |
| node-pty on Windows, and the helper that ends processes | `src/main/terminal/windows-pty.ts` |
| The kept output and its sizes | `src/main/terminal/replay-buffer.ts` |
| The modes set in output no longer kept | `src/main/terminal/terminal-modes.ts` |
| Answers to a program's requests | `src/main/terminal/cursor-answers.ts`, `src/shared/terminal/cursor-answer.ts` |
| The console's own request on Windows | `src/main/terminal/console-request.ts` |
| Reading OSC 633 and the alternate screen | `src/main/terminal/osc.ts` |
| Whether a command runs, from the list of processes | `src/main/terminal/running-command.ts` |
| The question before a close | `src/renderer/canvas/close-question.ts`, `src/renderer/canvas/overlays/CloseQuestion.tsx` |
| worfy's `ZDOTDIR` folder | `src/main/terminal/shell-integration.ts` |
| The zsh scripts | `src/main/terminal/zsh` |
| The Node: xterm.js, status, header | `src/renderer/canvas/nodes/TerminalNode.tsx` |
| Writing the replay; two views; mouse at zoom; alternate screen | `src/renderer/canvas/nodes/terminal-replay.ts`, `src/renderer/canvas/nodes/terminal-views.ts`, `src/renderer/canvas/nodes/terminal-mouse.ts`, `src/renderer/canvas/nodes/terminal-alt-buffer.ts` |
| Sending input, in pieces when it is long | `src/renderer/canvas/nodes/terminal-input.ts` |
| Telling typing from a terminal's answer | `src/renderer/canvas/nodes/terminal-user-input.ts` |
| The stand-in for read-only access | `src/renderer/canvas/ReadOnlyTerminal.tsx` |
| The shell setting of a Project | `src/renderer/shell/ProjectSettings.tsx`, `src/shared/projects/action-templates.ts` |
| Keys of the shell on Windows | `src/renderer/platform.ts`, `src/renderer/shortcuts/match.ts`, `src/shared/shortcuts.ts` |

**Data flow.** The Node calls `terminal.open` with its Project, Node id and size. `TerminalRegistry` starts the shell, or
attaches the caller as a subscriber, and answers with the replay, `end` and the sizes. From then on, for every chunk from
node-pty, the registry appends it to `ReplayBuffer`, sends `terminal.output` to each subscriber, feeds `ShellTracker` for
a zsh with the integration, then posts it to the headless screen. Typing and pasting go back on `terminal.input`, and a
click on `terminal.takeSize`. An answer of xterm.js to a program goes on `terminal.input` marked `reply`, which does not
take the size.

**Snippet terminals.** Run on a command block of a chat ([Sessions](sessions.md)) starts the same shell in the same registry,
but the shell runs the text of the block and exits. The text goes in the environment variable `WORFY_RUN_COMMAND`, so
nothing quotes it on its way: a POSIX shell evaluates it as a login shell (zsh also as an interactive one, for `.zshrc`),
PowerShell with `Invoke-Expression`. Ctrl+C ends the whole run, not only its current line. csh and tcsh are refused with
the reason. There is no shell integration and no Terminal AI in it. Main takes the Session, the block and the text from the
window and finds the folder by itself, from where Resume takes it; a Session it does not know, and one whose folder it does
not know, are refused. What the command left in the background (`pnpm dev &`) ends with the run: on macOS its process group
gets SIGHUP and, when it is still there, SIGKILL a second later; on Windows the console closes. A program that made a
session of its own, a daemon, stays. Run again waits for it, and so do Close and the end of worfy. The `terminal.snippet.*` channels serve windows of this Machine only: they are
`local`, so a Linked machine cannot call them, and a Card and an agent have no way to them. Main is the one subscriber of
each shell, so the terminal outlives every view; the kept output has the limit of a Terminal. A removed Project ends its
Snippet terminals, and quitting worfy ends all. `/clear` ends none: the Session's terminals go to its new conversation with
their shells and output, marked `earlier`, and the chat shows them under the transcript, since their blocks are not in it.

The "Sign in with gh" dialog of the account step uses the same registry class with `gh` itself as the process, without a
shell and without the integration. That registry is in `src/main/github/accounts.ts`, the dialog in
`src/renderer/projects/GithubAccount.tsx`, and its handlers and the registry's instance in `src/main/ipc/projects.ts`.

**Main tests.**

- `test/e2e/terminal.spec.ts`: the whole Feature in the app, including several windows, zoom, restart and the packaged app.
- `test/contract/terminal.test.ts`: the channels on a real pty, the size rule and the wiring to Layout, Projects and quit.
- `test/contract/terminal-shell-integration.test.ts`: startup files, history, the nonce, no integration elsewhere.
- `test/unit/close-question.test.tsx`, `test/unit/terminal-running.test.ts`, `test/contract/terminal-running.test.ts`: the
  question before a close, and whether a command runs, in real shells.
- `test/contract/terminal-cursor.test.ts`, `test/unit/terminal-replies.test.tsx`: answers to programs, colour queries, floods.
- `test/unit/terminal-osc.test.ts`, `test/unit/terminal-replay.test.ts`: the parser and the replay.
- `test/unit/terminal-modes.test.ts`: the modes after output no longer kept, compared with a terminal that got all of it.
- `test/unit/terminal-node-shell.test.tsx`: Restart in focus mode, an exit before the answer to an open, a long paste.
- `test/contract/link-access.test.ts`, `test/e2e/linked-read-only.spec.ts`: access of a Linked machine.
- `test/unit/snippet-command.test.ts`, `test/unit/terminal-run.test.ts`, `test/contract/terminal-snippet.test.ts`,
  `test/unit/snippet-terminal.test.tsx`, `test/contract/session-clear-carries.test.ts`: Snippet terminals.
- Windows: `test/contract/terminal-windows.test.ts`, `test/contract/terminal-git-bash-close.test.ts`,
  `test/unit/terminal-shell.test.ts`, `test/unit/terminal-console.test.ts`, `test/unit/console-request.test.ts`,
  `test/unit/terminal-git-bash-close.test.ts`.

## Terminal AI

### Behaviour

Terminal AI proposes text for the input line of a zsh Terminal. It never runs a command: Enter stays with the user. It
has four functions, each with its own switch in Settings. It never prints into the output of the Terminal: the line
editor of zsh draws the grey text.

**Suggestion.** Grey text after the cursor that continues the line. It comes from two sources:

- **The history of commands.** On every change of the line, zsh looks for the last command that starts with the typed
  text. No process starts and worfy is not asked. The same grey text shows on every screen of the shell.
- **The model.** When the history has nothing and the line stays unchanged for 600 ms, the model is asked. Its answer is
  shown only if it starts with what was typed. Typing cancels the question, and a late answer is not shown.

The model is not asked about an empty line, a line that starts with a space, a line that starts with `# `, a line worfy
inserted or a line taken from a Suggestion, until the user changes it. When the first line of a command starts with a space
or a tab, the model is not asked about its next lines either, such as the body of a here-doc.

| Key | Effect |
|---|---|
| → at the end of the line | Takes the whole Suggestion. Elsewhere in the line it moves the cursor as usual. |
| Alt+→ | Takes one word. Without a Suggestion it moves one word forward. |
| Esc | Hides the grey text until the line changes, then does what Esc did before (leaves insert mode in the vi keymap). |

Typing the start of the grey text keeps the rest of it grey. When the user has zsh-autosuggestions loaded, worfy draws no
Suggestion of its own and does not ask the model. The other functions work as usual.

**Next command.** On the first prompt after a command, while the line is empty, the model proposes the next command in
grey after a pause of 800 ms. Typing during the pause or before the answer cancels the question. → takes the answer. Enter
on the empty line runs nothing, because the grey text is not part of the line. Nothing is asked on the first prompt of the
shell, after an empty line or Ctrl+C, after a command that starts with a space, or on a prompt that already has text in it.

**Command request.** A request in words, answered by a command in the input line. There are two ways to ask:

- Type `# ` and words, then press Enter. The line does not run and does not go into the history. A grey "asking Claude…"
  appears, and any key before the answer cancels the request and leaves the line. `#comment` without the space and `# `
  without words are ordinary lines. So is `# ` with words on a later line of a command, inside a here-doc or an open quote.
- On a macOS screen, press ⌘I in a Terminal. A panel opens under the first row of the screen. Enter asks. When the command
  is in the line, the panel closes and the focus goes back to the terminal, unless the user went on to another field
  meanwhile: then it stays there. Esc closes the panel and always gives the focus back. On a refusal, in a busy Terminal or
  with an empty field, the panel stays open with its words and takes no focus. ⌘I with the panel open goes to its field.
  The panel also sends the line typed in the shell, read off the screen. When the panel is not available (no zsh connected
  to Terminal AI, or Command request off), ⌘I stays with xterm.js and the shell receives nothing. Ctrl+I always reaches the
  shell: in a terminal it is Tab.

A command that starts in the Terminal, typed on any screen, cancels the request of the panel, because the line it was asked
for is gone. The panel says "Cancelled" and keeps the words.

The words stay when the Node scrolls out of sight. When it comes back, the panel is open with them and leaves the focus
where it is. A request that was waiting is cancelled as the Node goes, and the panel
says "Cancelled". Esc, an answer in the line, a new shell (Restart, on any screen), Command request turned off and the Node
leaving the Layout drop the words. Only the memory of the window holds them, so a reload drops them too. The tile of focus mode and the Canvas Node have
a panel each: words left in the tile are there when focus mode shows the Terminal again, not on the Canvas.

A refusal is a short note in the line or in the panel. Fix shows the same texts in its toast:

| Note | Cause |
|---|---|
| Limits reached until 14:20 | The Limits reject the request. Another day is named. The panel and Fix write the time by the clock of the computer that shows them, the line of the shell by the clock of the Terminal's Machine. At that time the panel and the toast of Fix take the note away by themselves, or within a minute after the computer wakes when it slept then; a toast with the pointer or the keyboard focus on it goes when they leave it. The line of the shell keeps it until its next prompt. |
| Terminal AI is off | The function is off in Settings. |
| Terminal is busy | A command is running, or a full-screen program holds the Terminal. One that died without leaving the alternate screen, for example when ssh lost its connection, holds it only until its command ends. |
| Cancelled | A command started in the Terminal, a newer request took its place, the Node left the screen, or, for Fix, the line changed. |
| Claude did not answer in time | The 30 seconds ran out. |
| Claude had no command for that | The answer was empty. |
| Claude could not answer | Any other failure. |
| The shell is not ready yet | The shell has not reported its folder. |

**Fix.** After a command that ended with an exit code other than 0, the header of the Node shows a Fix button, while zsh
is connected to Terminal AI and Fix is on in Settings. It stays until a new command starts. A command that started with a
space never brings it. Pressing it asks for a corrected
command and puts it into the line. A line that changes while Fix is asking stays as typed: the Fix says "Cancelled" at
once, and the button stays for another try. The focus returns to the terminal, so Enter runs it, and the button goes away on every
screen. When the user went on to another field while Fix was asking, the focus stays there. Pressing the button takes the
focus out of a field outside this Node, so nothing typed on there ends up in the line. The field of this Terminal's own panel
keeps the focus. While the request runs the button reads "Fixing…". A refusal shows in an error toast that names the Terminal,
until the next press or until the toast is closed; one of the Limits also closes by itself at their reset.

**Settings.** The section "Terminal AI" belongs to the Machine, so it applies to all Projects there.

| Switch | Default | Note |
|---|---|---|
| Terminal AI | on | All functions. Rows under it say "Off while Terminal AI is off." |
| Suggestion | on | Also turns off the Suggestion from history. |
| Ask Claude when history has nothing | on | Only the model behind Suggestion. |
| Next command | on | |
| Next command model | Sonnet | Sonnet or Haiku. |
| Command request | on | |
| Fix | on | |

A change reaches running shells at once: turning off Suggestion takes the grey text from a zsh that already runs.

**Limits.** Every request is reported to the Limits meter. Terminal AI stops by itself and starts again without a new
request when the window resets:

- Suggestion and Next command stop while the 5-hour window is used above 80%, or while any window in force has the status
  `allowed_warning` or `rejected`. They stop silently, while the Suggestion from history goes on.
- Command request and Fix stop only on `rejected`.

The week of a model counts only for the functions that ask that model: Suggestion asks Haiku, Command request and Fix ask
Sonnet, and Next command the model chosen in Settings. A window whose reset time has passed does not count, and unknown Limits let everything through. A row in Settings shows
"Paused by Limits until 14:20" for a stopped function.

**What the model receives.**

- The line, the folder, up to 20 last commands of this Terminal, the git branch and the exit code of the last command.
- For Command request, the words as well. For Fix, up to 50 last lines of the failed command's output.
- Never environment variables, and no output for the other functions.

Every field is trimmed, and secrets of known shapes are replaced with `[redacted]`: tokens and keys, passwords in
options (`--db-password`, `--access-token`) and URLs, values of variables and headers whose name says they are secrets
(`DB_PASS=`, `MYSQL_PWD=`, `X-Api-Key:`), private key blocks. Behind a name that says less (`pass`, a header,
`--access-token`) only a value that looks like a secret goes, a key of parts joined by dots (`hvs.…`) too:
`pass=12 fail=1`, `pass=pass+1`, `id-token: write` and `DB_PASS=$DB_PASS` stay, and so do a file and an expression of
code after the bare name `pass` (`pass=test2.spec.ts`, `pass=stats.p95`). So a password after `pass=` that looks like a
file name, such as `Kq9x7Wz2.sh`, stays visible too; after `db_pass=` it is hidden. The patterns for a quoted password,
one glued to `curl -u`, the proxy password of curl, the password of `sshpass -p` and `redis-cli -a`, a value with an
escaped character and `"token": "…"` of JSON are the same as in [Masking](masking.md). A line or command that starts
with a space stays out of the context, a command of several lines as a whole. Nothing goes out while a command runs,
because what is typed then may be a password, or while a full-screen program holds the Terminal. The log names each
process start and the function and model of each request. It never has the words, the line, the context or the answer.

**Linked machines.** The settings and the state are local to each Machine, and a Linked machine does not reach them. From a
Linked machine's screen with write access, Fix works on any system, and the panel works only on a macOS screen, because ⌘I
is a key of the screen. The Machine of the Terminal asks the model on its own subscription and within its own Limits.

#### Windows

A Terminal whose Machine runs Windows is never zsh, so none of the functions works in it. The Settings section is still shown,
with the hint "Works in zsh Terminals." From a Windows screen, in a Terminal of a Mac, Suggestion, Next command, the `# ` line
and Fix work. Only the panel does not, because the ⌘I shortcut exists on macOS only.

### How it works

- **It is not a Session.** Requests go to a separate Claude Code process through the Agent SDK. It has no settings of the
  user or Project, no MCP servers, no tools, no transcript and one turn, so the model can only answer with text. It signs in
  by subscription, without API keys. Each request runs in an empty folder of worfy's data folder, because worfy takes a
  process whose folder is inside a Project for a Session of that Project. Reasons: [ADR-0058](../adr/0058-terminal-ai-assist-process.md).
- **One process for all Terminals, one request per process.** The first request starts a spare process. A request takes it
  for one turn, the process is then closed and the next spare starts at once. A spare without requests for 10 minutes is
  closed. Since a request carries no history, a request of one Project holds no commands of another.
- **One request in flight.** Suggestion and Next command are automatic: a new automatic request cancels an automatic one.
  Command request and Fix are on demand: they cancel an automatic request and are never cancelled by one. A second on-demand
  request waits, and an automatic request is refused meanwhile.

| Function | Model | Time limit |
|---|---|---|
| Suggestion | Haiku 5.5 at low effort | 5 s |
| Next command | Sonnet at low effort, or Haiku 5.5 at low effort by Settings | 8 s |
| Command request | Sonnet at low effort | 30 s |
| Fix | Sonnet at low effort | 30 s |

- **Haiku is named by its id.** Requests on Haiku name `claude-haiku-5-5`, never the alias `haiku`, so the model stays the
  same when the alias moves. Haiku 5.5 cannot run without thinking: requests send no thinking switch, and low effort keeps
  the thinking short.
- **A Suggestion that would come late is dropped.** Only its 5 s limit or an answer that no longer continues the typed line
  ends it. Thinking does not. Neither does a process that could not apply a setting: that writes a line in the log, and the
  answer is taken. The text of thinking never reaches the Suggestion: the answer is made of the text and the result of the
  turn only.
- **A refused process.** When a process refuses a request before the prompt went out, Command request and Fix retry once by
  starting a new process, and Suggestion and Next command give up.
- **The answer is one command.** Its first line is taken, without backticks, a code block or a `$ ` prompt.
- **The shell is the client.** Line editing happens in zsh, so main cannot see the line. zsh widgets send it to main over a
  Unix socket, one message per line, and main answers with text to show or a line to insert. zsh draws the grey text itself,
  and Terminal AI writes nothing into the pty. Fix and the panel start with an IPC channel instead of a message from the
  shell, and they end with the same insert. Only an `insert` changes the line, and nothing presses Enter.
- **The link exists only while a line is edited.** zsh cannot keep a descriptor from the programs it starts. So the shell says
  `bye` and closes the connection before a command, and says `hello` again at the next prompt. main closes its side too. The
  same happens around functions worfy did not write that run at the prompt, such as a user's widget. An open question is then
  sent again under the same id, and main keeps it open meanwhile.
- **Access to the socket.** The file has mode 0600 in a folder of 0700. Each shell gets its own token, and a connection without
  a live, unused token is closed. The token stays in a shell variable that is not exported, so no program sees it.
- **Without the socket** the shell starts all the same, and the Suggestion from history goes on.

### Implementation

| What | Where |
|---|---|
| The model: process, queue, refusals | `src/main/terminal-ai/assist.ts` |
| What goes to the SDK | `src/main/vendors/claude/terminal-ai.ts` |
| The Limits rule | `src/main/terminal-ai/limits-gate.ts` |
| The settings file, `terminal-ai.json` in the data folder | `src/main/terminal-ai/settings.ts`, `src/shared/terminal-ai/settings.ts` |
| Context, redaction, output tail | `src/shared/terminal-ai/context.ts`, `src/shared/terminal-ai/redact.ts`, `src/shared/masking/command-forms.ts`, `src/shared/terminal-ai/output-tail.ts` |
| Shell state into a request | `src/main/terminal-ai/input.ts` |
| The git branch, from `HEAD` and only then from git | `src/main/terminal-ai/git-branch.ts` |
| The socket and its tokens | `src/main/terminal-ai/socket.ts` |
| The messages | `src/main/terminal-ai/protocol.ts` |
| Routing an ask to a function | `src/main/terminal-ai/shell-link.ts` |
| Handlers of Suggestion, Next command, Command request | `src/main/terminal-ai/features` |
| Fix | `src/main/terminal-ai/fix.ts`, `src/main/ipc/terminal-ai-fix.ts`, `src/shared/ipc/terminal-ai-fix.ts` |
| The ⌘I panel | `src/renderer/canvas/nodes/TerminalAiRequest.tsx`, `src/main/ipc/terminal-ai-request.ts`, `src/shared/ipc/terminal-ai-request.ts` |
| The words of a panel whose Node is off the screen | `src/renderer/canvas/nodes/terminal-request-draft.ts`, dropped by `src/renderer/canvas/useLayout.ts` |
| Reading the typed line off the screen | `src/renderer/canvas/nodes/terminal-line.ts` |
| The Settings section | `src/renderer/settings/TerminalAiSection.tsx`, `src/renderer/settings/useTerminalAi.ts`, `src/main/ipc/terminal-ai.ts`, `src/shared/ipc/terminal-ai.ts` |
| The link and grey text in zsh | `src/main/terminal/zsh/rc.d/10-assist.zsh` |
| Suggestion, Next command, Command request and Fix in zsh | `src/main/terminal/zsh/rc.d/20-suggest-ai.zsh`, `src/main/terminal/zsh/rc.d/30-next-command.zsh`, `src/main/terminal/zsh/rc.d/40-command-request.zsh`, `src/main/terminal/zsh/rc.d/50-fix.zsh` |
| The fake backend for tests | `src/main/terminal-ai/fake-backend.ts` |

A new function that the shell asks for adds its switch in the settings, its time limit, prompt and title in
`src/main/terminal-ai/options.ts`, a module under `src/main/terminal-ai/features` and a script under
`src/main/terminal/zsh/rc.d`. The module and the script are found by a glob, so `ShellLink` and the startup files do not
change.

**Data flow of a Suggestion from the model.** `20-suggest-ai.zsh` waits for the pause and sends `ask <id> suggest <line>`.
`ShellLink` passes it to the handler of `suggest`, which builds the input from `ShellState` and calls `AssistService.request`.
The service checks the refusals, takes the spare process, finds the branch, runs `prepareContext` and claims the process. The
answer goes back as `show <id> <text>`, and `10-assist.zsh` draws it if that ask is still open.

**Data flow of a Fix.** `FailedCommands` keeps the failed command of each Terminal from the shell events. `terminalAi.fix.state`
and `terminalAi.fix.changed` tell the Node whether the button is there. `terminalAi.fix.run` calls `runFix`, and the answer goes
to the shell as `insert`. An answer that arrives after a new command started is dropped. Only the shell sees the line, so
`runFix` tells it of the press with `fix <id>`, again after every `hello` while it asks, and the shell answers `cancel <id>`,
with nothing of the line, once the line changes. `fixed <id>` before the `insert` marks the answer: one that crossed that
`cancel` is dropped too, and the line shows "Fix cancelled: the line changed" in grey.

**The channels.** `terminalAi.state`, `terminalAi.setSettings` and `terminalAi.changed` are `local`. The `terminalAi.fix.*` and
`terminalAi.request*` channels are `project`, so they work with a Terminal of the Project.

**Testing without Claude.** With `WORFY_AGENT=fake` the app takes the file fake and never loads the SDK. Under vitest the real
backend throws before the SDK loads, so a test never spends the subscription.

**Main tests.**

- `test/contract/terminal-ai-assist.test.ts`: the process, the queue, the timeouts, refusals, Limits and the channels.
- `test/contract/terminal-ai-zle.test.ts`, `test/contract/terminal-ai-zle-prompt.test.ts`: zsh on a real shell: keys, socket,
  link around commands and widgets, what does not leak.
- `test/contract/terminal-ai-suggest.test.ts`, `test/contract/terminal-ai-next-command.test.ts`,
  `test/contract/terminal-ai-request.test.ts`, `test/contract/terminal-ai-fix.test.ts`: each function on a real zsh.
- `test/contract/terminal-ai-git-branch.test.ts`: the branch.
- `test/unit/terminal-ai-limits-gate.test.ts`, `test/unit/terminal-ai-options.test.ts`, `test/unit/terminal-ai-context.test.ts`,
  `test/unit/terminal-ai-redact.test.ts`, `test/unit/secret-command-forms.test.ts`, `test/unit/terminal-ai-protocol.test.ts`: the pure rules.
- `test/unit/terminal-ai-settings.test.tsx`, `test/unit/terminal-ai-request.test.tsx`, `test/unit/terminal-ai-fix-button.test.tsx`:
  the interface.
- `test/e2e/terminal-ai-history.spec.ts`, `test/e2e/terminal-ai-suggest.spec.ts`, `test/e2e/terminal-ai-next-command.spec.ts`,
  `test/e2e/terminal-ai-request.spec.ts`, `test/e2e/terminal-ai-fix.spec.ts`, `test/e2e/terminal-ai-settings.spec.ts`: the
  functions in the app, on the fake backend. They are skipped on Windows, except where the Settings section needs no zsh.

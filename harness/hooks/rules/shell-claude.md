## Shell commands without a confirmation

Claude Code asks a human before the shell commands below, even in `bypassPermissions`, and no allow
rule lets them through. In a session without a human (an unattended run) the request is denied and
the step breaks.

- `rm` or `rmdir` whose target could shrink to `/` or to a whole folder: a glob after `cd`
  (`rm -rf *`), or `$VAR/` followed by a glob, another `$VAR`, a `/` or nothing (`rm -rf "$M/$d"`,
  `rm -rf $T/*`), even when the folder came from `mktemp -d`. Delete by a literal path
  (`rm -rf /tmp/x/trace`) or by a variable and a fixed name (`rm -f "$L/holder.json"`). Need a clean
  folder — make a new one with `mktemp -d`; do not clean the old one. An `rm` in a loop or a
  condition is as unresolvable: name every target in one `rm`.
- A multi-line `sh -c`, `bash -c` or `zsh -c` script that may delete something and that Claude Code
  could not check (zsh built-ins such as `zmodload` count), or one fed to a shell as a here-document
  (`bash <<'EOF'`). Put a multi-line script into a file in your own scratchpad subdirectory and run
  the file (`zsh -f <file>`).
- With isolation `"worktree"`, git that Claude Code cannot prove stays in the tree: one git command
  per call, literal paths, no `$(…)`, loops or `xargs`; read main by `git show origin/main:<path>`,
  not by `cd` to the shared checkout.

Quote a glob argument (`--include='*.ts'`): zsh stops at one that matches nothing.

In a session without a human a question is refused too: there, do not call `AskUserQuestion`.
Decide by the project's rules, recorded decisions and the brief; say so in the report. A choice only
the user can make (money, deleted data, an irreversible step, an unrecorded direction) goes into the
ticket as a question; go on with work it does not block.

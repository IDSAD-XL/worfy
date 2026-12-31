# ship-ticket, step 6: manual GUI checks

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/ship-ticket/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**Manual GUI checks.** An acceptance item that can only be checked by hand in the GUI is checked
by the agent itself if the OS has granted screen recording and control (macOS: Screen Recording and
Accessibility). Strictly one such agent at a time (in a wave — the brief's "GUI checks" line);
keystrokes only to the app's frontmost process and only after checking that it is frontmost;
screenshots only of the app's window, not the whole screen; do not touch system settings.
An agent started from inside an app (an Autopilot or worfy Session) runs as that app's child: an
OS-level capture (`screencapture` and the like) makes macOS ask Screen Recording for the app itself,
and granting it quits and reopens the app, which kills the whole run (worfy-harness, 2026-10-07).
Such agents never capture the screen through the OS: screenshots come only from Playwright
(`page.screenshot`) of their own build, and a native dialog is checked by a test with a stubbed
dialog, not by a picture. Launching
"as from Finder" from the agent's shell: `open <app>` passes the agent's environment to the app
(`CLAUDECODE`, `CLAUDE_CODE_*`, `ANTHROPIC_BASE_URL`, the full PATH) — such a launch is not the
same as Finder; launch through `env -i` with the launchd environment (HOME, USER, LOGNAME, SHELL,
TMPDIR, PATH=/usr/bin:/bin:/usr/sbin:/sbin). Several builds with one bundle id on disk — macOS may
open the wrong one (a click on a notification, `open -b`): before the check, verify the process
path (`ps -o comm= -p <pid>`). No permissions, or the check cannot be automated — the item stays
`[ ]` with a line "not verified: <why>" (in the docs' language) in the
ticket's result section: that is an honest gap, not a review finding.

On Windows the same rules hold, with these steps instead of the macOS ones. Screenshots come only
from Playwright (`page.screenshot`) of the agent's own build, as on macOS; Windows has no per-app
Screen Recording or Accessibility grant to ask for, and the agent still captures only the app's own
window and types only into the app's own frontmost window. Launching "as from the Start menu": a
program started from the agent's shell inherits the agent's environment (`CLAUDECODE`,
`CLAUDE_CODE_*`, the agent's PATH and `NoDefaultCurrentDirectoryInExePath=1`, which Claude Code sets
for its processes), so such a launch is not the same as a click in the Start menu. Launch through
Explorer instead, `explorer.exe "$(cygpath -w <path to the .exe>)"`: the program then starts from
Explorer's environment. `explorer.exe` may exit with code 1 even when it started the program, so
check the process, not the exit code. Several builds of one app id on disk — before the check,
verify the process path:
`powershell -NoProfile -Command "(Get-Process -Id <pid>).Path"` (the pid of every copy:
`powershell -NoProfile -Command "Get-Process <name> | Select-Object Id,Path"`). Where the installer
puts the app and where the stable copy lives on Windows — the project's glossary (`F docs.context`).

**When an item needs a picture.** Decide by what the item of `F tickets.done_section` says:
- it is about **how something looks** — layout, color, a label, the state of a control, a theme: a
  screenshot of the app's window in both themes (light and dark), Evidence kind `screenshot`;
- it is about **motion** — an animation, a drag, a sequence over several screens, timing (something
  appears after N seconds, stays, goes away): a clip with its contact sheet next to it (one frame a
  second, the second under each frame), Evidence kind `video`. The sheet covers the scenario only: the
  app's start and quit at both ends of the clip are not on it;
- **anything else** gets no picture: a test with its exit code proves it. A picture "just in case" is
  one more file whose pixels someone must check by hand.

A picture comes only from your own build with fixture data (a temporary project, a fake agent, no
data of this machine), taken through the project's e2e test runner; never from an installed or stable
copy of the app. `scrub:` goes on its line only after every frame of the contact sheet has been
checked (for a screenshot, the screenshot itself): no Machine, host or user names and no terminal text
that must not be public. For a clip of such a fixture build that check may be the agent's own, and so it
may for a picture of such a build that a Check recipe shows ("A picture of a Check recipe" below); any
other screenshot, and a clip of anything else, waits for a person, as below.

**A manual item is written for the owner.** One step per item:
`Do: <what the owner does> → Expect: <what the owner should see>`, the two labels in the language of
the project's documents. Under it goes a `needs: <platform> [<copy>]` line that names where the owner
checks it. A longer check is several such items, one per step, never one item with a list of steps.
What the orchestrator prepares before the owner's steps (a sandbox, a fixture, an update of the stable
copy) is not a manual item: it goes into the same ticket as items without the manual mark, before the
step it serves. The owner reads the steps in the ticket itself, in the order of its items; worfy's
Acceptance view shows each manual item with the prepared items of its ticket, and a separate file of
steps is not kept once the owner has accepted the Acceptance view.

**A Check recipe for a manual item.** A small file beside the ticket from which worfy's Acceptance view opens the right
place and shows the owner where to look. Only worfy reads it, so write one only when worfy runs this session:
`printenv WORFY_STATUS_BY_APP` prints `1`. Otherwise no recipe, and nothing of this paragraph. Write it in the same PR,
while you still have the state in your hands:
- First, does the item need the owner's eyes at all? An item a test proves gets **no** recipe: name the test in the
  report, and the orchestrator closes the item by a check the owner has delegated.
- Every other manual item, a decision to confirm and the line that the owner accepted the epic too, gets `<tickets root>/<epic>/checks/<NN>-<item>.json` and under it the line
  `- check: ../checks/<NN>-<item>.json`. The format is `${CLAUDE_PLUGIN_ROOT}/bin/TICKETS.md`, "Check recipe". `place` is
  `text` for a decision, `pictures` for a look that pictures of your own build show, `app` only for a screen of
  worfy itself.
- worfy cannot open it — it needs a live model, a real account, another computer, a week — then say so: `cannot` and
  `why`, one phrase for the owner without codes. An honest `cannot` is a right answer; a recipe that only looks like the
  check is not.
- The owner presses one button and the place is on the screen, with no agent beside them. So `do` starts at what is
  already there ("Press Resume at the bottom"), never with "open", "ask the agent" or "a window will open"; `see` is what
  must be there, not that something opened. `not_real` names what is made up.
- **A picture of a Check recipe** goes into git with the recipe, or the owner gets an empty place. You may check it yourself
  when it is from your own build with fixture data and nothing else, and you have looked at every pixel of it: no Machine,
  host or user name, no path of a home folder, no terminal text that must not be public. Then commit it and write its line
  `ticket evidence <epic> <NN> <item> screenshot pass --ref '`<path of the picture>`' --copy dev --scrub <YYYY-MM-DD>`, where
  `<item>` is an item **without** the manual mark, the one the picture or the recipe serves. Never under the manual item
  itself: that line would prove it, and the owner would not be asked. No such item in the ticket, or a picture of anything
  else: the picture waits for a person ("Evidence of a manual item" below), the manual item gets no recipe yet, and the
  report says so.
- Before the PR, with the pictures and the data added to git:
  `"${CLAUDE_PLUGIN_ROOT}/bin/check-recipe" --changed; echo "EXIT=$?"`. `EXIT=1` lists what is wrong, one
  line each: fix the recipe, not the item, whose words the owner's decision is tied to.

**Evidence of a manual item.** A manual item (`F tickets.manual_mark`) is proved only by a person:
the owner's word or a screenshot a person has checked. An agent's own look is no such proof, with one
exception: a clip of the fixture build whose every contact sheet frame the agent itself has checked
gets the agent's `video` line with `scrub:` (`ticket evidence <epic> <NN> <item> video pass --ref '`<path of the clip>`' --copy dev --scrub <YYYY-MM-DD>`),
and the owner looks at such clips by sample. `ticket`
is the script of `F tickets.status_tool`; its line goes under the item of `F tickets.done_section`.
- The owner's word: the orchestrator writes
  `ticket evidence <epic> <NN> <item> owner-check pass --ref "<date>: <the owner's word>" --copy <copy>; echo "EXIT=$?"`,
  where `<copy>` is the copy of the app the owner looked at (`stable`, `installed` or `dev`). Add
  `--platform <mac|windows|linux>` when the owner looked on another machine; a host name never goes
  into the line.
- A screenshot: whoever took it writes
  `ticket evidence <epic> <NN> <item> screenshot pass --ref '`<path relative to the ticket file>`' --copy <copy> --scrub <YYYY-MM-DD>; echo "EXIT=$?"`
  once a person has checked its pixels: no Machine, host or user names and no terminal text that must
  not be public. `--scrub` is the date of that check, and a screenshot line needs it: without it the
  privacy check (`evidence-check`) reports the new screenshot as one that needs a human check.
  Put the file in its place first: the path comes first in `--ref`, and with no file there, or a
  symbolic link, `ticket` refuses the line (`EXIT=2`).
- A screenshot no person has checked yet gets no line and is not committed: name it in the report,
  for the person who checks it. The one exception is a picture of a Check recipe from your own build with
  fixture data, which you may check yourself; its line goes under an item without the manual mark (above).

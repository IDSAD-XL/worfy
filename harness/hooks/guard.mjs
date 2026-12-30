#!/usr/bin/env node
// PreToolUse: refuses commands that destroy uncommitted work, pipes that swallow the exit code of
// checks, and — in a Silent project or with `attribution: off` — commit messages, branch names and PR
// texts that carry traces of the workflow (section 3, bin/silent-check). Section 4 refuses a
// subagent's `ticket mark`, and `profile-set` of the fields the merge condition depends on. Section 5
// refuses, in any permission mode, a write or a removal in a protected area (lib/protected-areas.cjs: the
// hard-deny areas of worfy's approval policy), a direct write into .git/hooks/ or .git/config, and the
// commands of the policy's os-settings and run-download rules; a manual Claude Code Session is asked instead.
// Section 6 keeps merges to bin/land in a project with a profile, in any permission mode and for any Session:
// `gh pr merge <N>` goes on only when `land --check <N>` answers ready, and a merge past land (--admin, --auto, the
// REST API, GraphQL), a push into the main branch or its removal, a force push without a lease and the commit
// statuses the merge condition reads (review, check/*, deploy) are refused. Section 7 refuses EnterWorktree to a
// subagent that is in its worktree already or at the repository root, with the next step; section 8 refuses an
// implementer subagent the commands that wait for CI (gh run watch, a loop over gh pr checks); section 9 refuses the main
// Session of Claude Code a wait in the foreground (gh run watch, land --watch, a long loop with sleep); section 11 refuses
// a heavy check outside the queue of bin/heavy while the computer is short of memory. Section 10, the
// first a shell command meets, refuses a scheduled run on Codex whatever writes to GitHub. Every other section reads
// a command past the shell's keywords that open it (if/then, do, { }, !, time, a function body: pastKeywords in the lexer).
//
// The matcher of hooks.json is Bash, Monitor, apply_patch (Codex), the file tools of Claude Code (Edit, Write,
// MultiEdit, NotebookEdit) and EnterWorktree. A file tool meets section 5 only, EnterWorktree section 7 only; a
// shell command (Bash, and the command Monitor runs) meets every other section, except that sections 2 and 9 judge Bash
// only: a Monitor command is a watch, not a check run, and it holds no turn.
//
// The refusal log. With WORFY_GUARD_LOG set (worfy sets it for every Session it starts, one file per
// Session, and carries the lines into the Journal of an Autopilot run), every refusal appends one line of
// JSON to that file; without it — a terminal, say — the guard writes nothing:
//   {"time":"<ISO 8601>","rule":"<id>","agent":"<agent_type>"|null,"agent_id":"<id>"|null,
//    "ticket":"<epic>/<NN>"|null,"tool":"<tool_name>","command":"<the command, or `<tool> <path>`, one
//    line, at most 200 characters>","session":"<session_id>"|null,"cwd":"<directory>"}
// agent_id null — the main Session (agent is agent_type, which the main thread of a Session started with
// --agent carries too, so it does not tell a subagent); ticket — always null since the rule that read a ticket
// went (2026-12-07), kept for the readers of the log. The rule ids: read-only-agent, interactive-shell,
// uncommitted-work, pipe-exit-code, workflow-traces, ticket-mark-subagent, profile-set-merge-fields; section 5 refuses by the ids of the policy:
// the area (claude-home, codex-home, ssh, gnupg, gh-config, git-config, npmrc, shell-rc, library, appdata,
// worfy-data, harness-home), git-files, os-settings, run-download; section 6: merge-flag, merge-outside-land,
// merge-api, merge-by-people, push-main, push-force, push-all, status-marks; section 7: enter-worktree; section 8:
// ci-poll-implementer; section 9: foreground-wait; section 11: heavy-queue; section 10: scheduled-push, scheduled-write.
//
// The decision is returned in the permissionDecision field. We always exit with zero: an error in
// the hook itself must neither break the session nor silently let a call through unnoticed.
//
// The parsing goes by the segments of the command and by its arguments, not by a string match:
// `git -C /p checkout HEAD -- .` and `git checkout -f .` are the same action,
// and they must be caught the same way.
//
// On Codex (the input tells, codex-input.mjs) the hook gets Codex's
// tools: `Bash` for a shell command, as under Claude Code, and `apply_patch` for a file edit (the
// matcher of hooks.json names both; Claude Code has no apply_patch). Two rules hold there besides the
// ones below:
//   - worfy-reviewer and worfy-scout edit no file: their apply_patch is denied by `agent_type`, as
//     Claude Code gives them no Edit or Write tool; their shell commands go through the rules below,
//     as their Bash does under Claude Code;
//   - an agent of the Harness opens no interactive shell or interpreter: what it would type there
//     later goes through Codex's write_stdin, which runs no PreToolUse hook (codex-rs/core/src/tools/
//     handlers/unified_exec/write_stdin.rs at rust-v0.166.0), so none of these rules would see it.
//     This deny is best effort and lexical, as every rule here is: it catches the plain starts
//     (`bash`, `node`, `python3`, `tmux`), and a program that reads its input can still be driven
//     (`cat | bash`, `sh /dev/stdin`, a REPL module, a wrapper it does not know). Closing it fully
//     takes Codex itself: no write_stdin for these agents, or a sandbox.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { codexAgent, isCodexInput, isHarnessAgent, READ_ONLY_AGENTS } from "./codex-input.mjs"
import { git as GIT, harnessHome as harnessHomeOf } from "./eval-env.cjs"
import { gateConfigFile, noGateRegistry } from "./gate-paths.mjs"
import { cachedProfile } from "./hook-cache.mjs"

// bin/ of this Harness: the folder above hooks/, found from this script's real file.
const BIN = path.join(path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)))), "bin")
const SILENT_CHECK = process.env.CLAUDE_SILENT_CHECK_BIN || path.join(BIN, "silent-check")
// bin/profile: which project's workspace a directory is (a gh api write sent from there), and the profile section 6
// judges a merge by.
const PROFILE = process.env.CLAUDE_PROFILE_BIN || path.join(BIN, "profile")
const require = createRequire(import.meta.url)
// The protected areas of section 5: the same list as the hard-deny areas of worfy's approval policy.
const { protectedAreas, withRealPaths, openPlaces, inWorkflowFolder, projectFolders, areaOf, gitFileOf, OS_SETTINGS, OS_SETTINGS_SOME, DEFAULTS_READS } = require("../lib/protected-areas.cjs")
// The main branch a profile names (section 6): one reading with bin/land.
const { baseBranch } = require("../lib/tickets-place.cjs")
// The memory of this computer (section 11).
const { memoryIsLow, readMemory, sayMemory } = require("../lib/computer-memory.cjs")

let raw = ""
process.stdin.setEncoding("utf8")
for await (const chunk of process.stdin) raw += chunk

// The end of the hook's own time: its limit in hooks.json is 30 s, and a hook that overruns it is stopped and the
// command runs unchecked. The sections that wait on another program (3: bin/silent-check; 6: bin/land) stop by it. A test
// may shorten it (CLAUDE_GUARD_HOOK_MS), never lengthen it.
const HOOK_UNTIL =
    Date.now() +
    (() => {
        const v = Number(process.env.CLAUDE_GUARD_HOOK_MS)
        return Number.isInteger(v) && v > 0 ? Math.min(v, 27000) : 27000
    })()
const ok = () => process.exit(0)
// The one way to refuse: the reason (what and why, then the next step, in English) goes back to the agent, and with
// WORFY_GUARD_LOG set one JSON line is appended to that file (the format is in the header). A log that cannot be
// written changes nothing: the refusal holds.
const deny = (reason, rule) => {
    const log = process.env.WORFY_GUARD_LOG
    if (log)
        try {
            fs.appendFileSync(log, JSON.stringify(denial(rule)) + "\n")
        } catch {}
    process.stdout.write(
        JSON.stringify({
            hookSpecificOutput: {
                hookEventName: "PreToolUse",
                permissionDecision: "deny",
                permissionDecisionReason: reason,
            },
        })
    )
    process.exit(0)
}

let payload
try {
    payload = JSON.parse(raw)
} catch {
    ok()
}
const codex = isCodexInput(payload)
const agent = codex ? codexAgent(payload) : ""
const tool = payload?.tool_name
// A subagent: Claude Code gives `agent_id` inside a subagent only (`agent_type` is also on the main thread of a
// Session started with --agent, as a recorded run of the pinned Claude Code showed), Codex gives both inside a subagent only.
const agentId = typeof payload?.agent_id === "string" ? payload.agent_id : ""
const agentName = typeof payload?.agent_type === "string" ? payload.agent_type : ""
const subagent = agentId !== "" || (codex && agent !== "")
if (codex && tool === "apply_patch" && READ_ONLY_AGENTS.has(agent))
    deny(
        `${agent} edits no file: on Codex its apply_patch is refused, as Claude Code gives a reviewer and a scout no Edit or Write tool. ` +
            "Name the change in your report instead of making it; shell commands that only read and check stay allowed.",
        "read-only-agent"
    )
// --- 7. EnterWorktree from a subagent ----------------------------------------------------------------------------------
// Claude Code refuses EnterWorktree to a subagent launched at the repository root, and a subagent launched with
// isolation "worktree" is in its tree already: the call is a wasted turn either way. A subagent (agent_id) whose working
// directory is inside a worktree under .claude/worktrees/ is told to work there; one at the root of a main checkout (a .git
// folder) is told to report it. Elsewhere, and for the main Session, the call goes on.
if (tool === "EnterWorktree" && agentId !== "") {
    const dir = cwdOf()
    const own = /^(.*?[\\/]\.claude[\\/]worktrees[\\/][^\\/]+)/.exec(dir)
    if (own) deny(`You were launched in your own worktree ${own[1]} (isolation "worktree"); work there, by absolute paths, and do not call EnterWorktree.`, "enter-worktree")
    let root = false
    try {
        root = fs.statSync(path.join(dir, ".git")).isDirectory()
    } catch {}
    if (root)
        deny(
            `A subagent at the repository root cannot enter a worktree (${dir}); report it — the orchestrator launches you with isolation "worktree".`,
            "enter-worktree"
        )
}
// The file tools only meet section 4; a shell command meets every section.
const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit", "apply_patch"])
// Monitor runs a shell command too: its command meets the same sections as a Bash command
const bash = tool === "Bash" || tool === "Monitor"
if (!bash && !FILE_TOOLS.has(tool)) ok()
const cmd = bash ? String(payload?.tool_input?.command ?? "") : ""

// --- 10. What a scheduled run on Codex writes to GitHub ------------------------------------------------------------
// A scheduled run (WORFY_SCHEDULED_RUN=1, which worfy sets for the Session of a Schedule's run) neither pushes nor
// writes to GitHub any other way — a pull request, a comment, a review, a merge, a writing `gh api` or curl: that waits
// for a person, as the owner decided for scheduled runs. On Claude Code worfy's own PreToolUse hook holds such a command
// until the owner answers; Codex runs in Full access with no such hook, so the guard refuses there, in any folder. What
// only reads goes on. Autopilot (WORFY_UNATTENDED alone) and a person's Codex Session keep their writes.
// One rule for both: lib/scheduled-run-command.mjs is built from the function worfy's hook asks. It is read before the
// other sections, so that none of them spends the hook's time first on a long command. A rule that cannot be loaded, and
// a command it cannot read, are refused. Lexical, as the rest: a script that runs gh or git itself passes.
if (bash && codex && process.env.WORFY_SCHEDULED_RUN === "1") {
    let found
    try {
        if (typeof payload.tool_input?.command !== "string") throw new Error("it is no text")
        found = (await import("../lib/scheduled-run-command.mjs")).scheduledCodexCommand(cmd, process.platform)
    } catch (e) {
        found = `a command that could not be read (${e?.message || e})`
    }
    if (found?.startsWith("a command "))
        deny(`This is ${found}, and it may write to GitHub, which in a scheduled run waits for a person. Run it in smaller, simpler parts.`, "scheduled-write")
    if (found !== null && /^(git |gh pr (create|new)$)/.test(found))
        deny(
            `\`${found}\`: A scheduled run does not push: it waits for a person. Leave the commits on the run's branch and say in your last message what is ready.`,
            "scheduled-push"
        )
    if (found !== null)
        deny(
            `\`${found}\`: A scheduled run does not write to GitHub: it waits for a person. Do not post it another way: show in your last message the whole text you would have posted, and where.`,
            "scheduled-write"
        )
}
if (bash && !cmd.trim()) ok()

// --- normalization ------------------------------------------------------------

// A heredoc body is data (in these repositories it is used to write documentation about these very
// commands), not calls.
const noHeredoc = cmd.replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?^\s*\1\s*$/gm, " <<data>> ")

// The last part of a path, folders separated by "/" or "\". Not `/.*[\\/]/`: on a long word with no separator that one starts
// again at each character, over 15 s for 200 000 of them. These two are functions, not constants: section 1 calls them.
function lastPart(word) {
    const s = String(word)
    return s.slice(Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\")) + 1)
}
function baseName(word) {
    return lastPart(word).replace(/\.(exe|cmd)$/i, "")
}

// What the functions section 1 shares with the later ones read (pastWrappers, givesFile through expandPath): a constant
// declared further down does not exist yet when section 1 runs, and the hook would die there. ASSIGNMENT — a word that
// sets a variable; ENV_LONG, ENV_VALUED — the long options of GNU env (macOS's has short ones alone), and those of them
// that take the next word as their value; ENV_LONG_UNSET — `--unset` by any of its beginnings (bothEnvs); ENV_ESCAPES —
// what a backslash and a letter stand for in a text of its -S; shellVars — the variables the command set itself
// (setShellVar); AREA_VARS — expandPath.
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
const ENV_LONG = ["argv0", "block-signal", "chdir", "debug", "default-signal", "help", "ignore-environment", "ignore-signal", "list-signal-handling", "null", "split-string", "unset", "version"]
const ENV_VALUED = ["argv0", "chdir", "split-string", "unset"]
const ENV_LONG_UNSET = /^--u(n(s(et?)?)?)?$/
const ENV_ESCAPES = new Map([["f", "\f"], ["n", "\n"], ["r", "\r"], ["t", "\t"], ["v", "\v"], ["_", " "], ...[..."#$\"'\\"].map((c) => [c, c])])
const shellVars = {}
const AREA_VARS = new Set(["APPDATA", "USERPROFILE", "XDG_CONFIG_HOME"])

// The leading word of the command — past environment assignments and wrappers.
const leadingWord = (s) => {
    const word = pastWrappers(s.trim().split(/\s+/))[0] ?? ""
    return word.slice(word.lastIndexOf("/") + 1)
}

// For search and text utilities the contents of quotes are data: searching for a string about
// a dangerous command and writing documentation about it is allowed.
const TEXT_ONLY =
    /^(grep|rg|ack|ag|cat|echo|printf|sed|awk|less|head|tail|find|jq|wc|diff|comm|bat|column|sort|uniq)$/
const textual = TEXT_ONLY.test(leadingWord(noHeredoc))

// --- 0. Codex: an interactive shell of an agent of the Harness ------------------
// A command whose first stage reads the session's input as commands: a shell, a language
// interpreter or a terminal multiplexer started without a script, a command given on the line or a
// redirected input. On Codex such a command opens an exec Session that write_stdin then types into
// unguarded. A command given is -c for a shell (-Command, -File, /c for PowerShell and cmd) and
// -c, -e, -p, -m for an interpreter; -v, --version, --help, --test and bash -n run no prompt.
// shortcut: the operand test takes any word that is not an option as a script (`bash --rcfile x`
// passes) and the lists name the common programs only; widen them when a refused start is seen to
// pass in a recording of Codex (test/fixtures/codex-messages/hooks/PreToolUse.jsonl).
const SHELLS = /^(sh|bash|zsh|dash|ksh|mksh|fish|csh|tcsh|ash|pwsh|powershell|cmd)$/
const INTERPRETERS = /^(node|nodejs|deno|bun|python|python2|python3|py|ipython|irb|ruby|perl|php|lua)$/
const MULTIPLEXERS = /^(tmux|screen|script)$/
const SHELL_GIVEN = /^(-c|-command|-file|-encodedcommand|\/c)$/i
const INTERPRETER_GIVEN = /^(-c|-e|-p|-m|--eval|--print)$/
const NO_PROMPT = /^(-v|-V|--version|-h|--help|--test|-n)$/
// `form` is the command with each quoted string as the word Q: a quoted script is an operand, and a
// quoted text is no command.
const interactiveStart = (form) => {
    for (const command of form.split(/&&|\|\||[;\n]|(?<![<>&])&(?![<>&])/)) {
        // Only the first stage of a pipeline reads the session's input, and not when it is redirected.
        const first = command.split("|")[0]
        if (/<<data>>|<<<|(^|\s)\d*<(?!<)/.test(first)) continue
        const all = first.trim().split(/\s+/).filter(Boolean)
        const words = pastWrappers(all)
        // `command -v bash` prints where bash is.
        if (!words.length || /(^|\s)command\s+-[pvV]*[vV](\s|$)/.test(all.slice(0, all.length - words.length).join(" "))) continue
        const name = lastPart(words[0]).replace(/\.exe$/i, "")
        const args = words.slice(1)
        if (MULTIPLEXERS.test(name)) return name
        if (!SHELLS.test(name) && !INTERPRETERS.test(name)) continue
        if (args.some((a) => NO_PROMPT.test(a))) continue
        const lower = args.map((a) => a.toLowerCase())
        if (lower.includes("-i") || lower.includes("-s") || lower.includes("-") || lower.includes("/k") || lower.includes("-noexit")) return name
        if (args.some((a) => (SHELLS.test(name) ? SHELL_GIVEN : INTERPRETER_GIVEN).test(a))) continue
        if (args.some((a) => !/^[-+]/.test(a) && !(name === "cmd" && a.startsWith("/")))) continue
        return name
    }
    return null
}
if (codex && isHarnessAgent(agent)) {
    const opened = interactiveStart(noHeredoc.replace(/'[^']*'/g, "Q").replace(/"[^"]*"/g, "Q"))
    if (opened)
        deny(
            `On Codex an agent of the Harness opens no interactive \`${opened}\`: what it would type into it later (write_stdin) passes no guard. ` +
                "Run each command as a shell command of its own, or give the program its script: `bash -c '…'`, `node script.mjs`, `python3 -c '…'`.",
            "interactive-shell"
        )
}

// --- 1. Destroying uncommitted work -------------------------------------------
const HOWTO =
    "\nThe right way: set the work aside with a temporary commit (`git commit -m wip`), and if a stash " +
    'cannot be avoided — `git stash push -u -m "<label>"`, note the SHA via ' +
    "`git stash list --format='%H %gs'` and bring it back with `git stash apply <sha>`.\n" +
    "If the edits really must be thrown away — tell the user so and give the command to them."

// `:/` is the root of the repository, from any folder of it.
const WIPES_ALL = (a) => [".", "./", "*", ":/", ":/."].includes(a)

// Programs that hand a quoted word to a shell, here or on another machine: `ssh pc 'cd x && git …'`, `cmd /c "…"`.
const RUNS_QUOTED = /^(ssh|docker|podman|pwsh|powershell|cmd|wsl|fish)$/

// The reason a simple command (its words past keywords) destroys uncommitted work, or null. firstOf reads
// the line with the shared lexer: quoted text is one word, and a subshell, an `if`, a `$( … )`, a shell's -c script and
// eval's words are read as commands; so are each word with a space of a RUNS_QUOTED program and, with no quotes, the
// line of `cmd /c` and of PowerShell's -Command (scriptOf). The words after PowerShell's `-File x.ps1` are arguments of
// that script (givesFile), not commands. Wrappers and shell arguments are read by the functions of section 6. Not firstOf's
// `wide` here: it reads constants the top level has not reached yet, and the hook would die before any section judged the
// command.
// Not read, as lexical as the rest of the guard: a program named through a variable, a heredoc fed to a shell.
function destroysWork(words) {
    const w = pastWrappers(words)
    const prog = programName(w[0] ?? "")
    if (RUNS_QUOTED.test(prog)) {
        const script = /^(cmd|pwsh|powershell)$/.test(prog) ? scriptOf(w) : null
        if (script === null && /^(pwsh|powershell)$/.test(prog) && givesFile(w)) return null
        for (const word of w.slice(1)) {
            const found = /\s/.test(word) ? firstOf(word, destroysWork, false) : null
            if (found) return found
        }
        return firstOf(script ?? "", destroysWork, false)
    }
    if (prog !== "git") return null
    // git's own options before the subcommand, as gitPush skips them
    let i = 1
    while (i < w.length && w[i].startsWith("-")) i += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(w[i]) ? 2 : 1
    const sub = w[i]
    const args = w.slice(i + 1)

    // `restore --staged` without --worktree only takes files off the index: the edits stay. In a cluster of short
    // options (`-qS`) the letters after `s` are its value, a tree, not options. git takes `--work` for --worktree too.
    const has = (long, short) => args.some((a) => a === long || short.test(a))
    const indexOnly = sub === "restore" && has("--staged", /^-[pqW]*S/) && !has("--worktree", /^-[pqS]*W|^--w/)
    if ((sub === "checkout" || sub === "restore") && !indexOnly && args.some(WIPES_ALL))
        return "`git " + sub + "` over the whole tree wipes uncommitted edits without a trace. Work has already been lost this way."

    // Changing the branch with force drops the edits git would otherwise refuse to lose. Of the short options only the
    // ones without a value may stand before the `f` of a cluster (`-qf`): in `-bfix/x` the `f` is of a branch name. The
    // words after `--` are paths.
    const options = args.includes("--") ? args.slice(0, args.indexOf("--")) : args
    if ((sub === "checkout" || sub === "switch") && options.some((a) => /^(--force|--discard-changes|-[dlmq]*f.*)$/.test(a)))
        return "`git " + sub + "` with force throws away uncommitted edits. Without the force option git keeps them, or stops and names the files in the way."

    if (sub === "reset" && args.includes("--hard")) return "`git reset --hard` wipes both the index and the working tree."

    if (sub === "clean" && args.some((a) => a === "--force" || /^-[a-zA-Z]*f/.test(a)))
        return "`git clean` with the force flag deletes untracked files irreversibly."

    if (sub === "stash") {
        const first = args[0]
        if (["pop", "drop", "clear"].includes(first))
            return "The stash stack is shared with all worktrees: `" + first + "` may take someone else's entry."
        const BARE = ["-u", "--include-untracked", "-k", "--keep-index", "-a", "--all", "save"]
        const named = args.some((a) => /^(-[a-zA-Z]*m|--message(=|$))/.test(a))
        if (!first || BARE.includes(first) || (first === "push" && !named))
            return "A bare `git stash` puts an unnamed entry onto the stack shared by all worktrees."
    }
    return null
}

const destroys = firstOf(cmd, destroysWork, false)
if (destroys) deny(destroys + HOWTO, "uncommitted-work")

// --- 2. A pipe that eats the exit code ----------------------------------------
// Filtering long output is right and necessary — the context is not unlimited. The only thing
// not allowed is losing the exit code while doing it: pipefail returns the code of the first failed
// command in the pipeline, without it only the code of the last one is visible (grep, tail, head).
// The line is judged simple command by simple command (lex: split on ; && || & newlines and parentheses, outside
// quotes; heredoc bodies are data). A check is fail-closed (isCheck): a simple command with a check word anywhere in it
// (VERIFY, the program word included: `vue-tsc`, `pytest-3`, `python -m pytest`, `ssh host pnpm test`, `bash -c "pnpm
// test"`, `node --run vitest`, `bun test`) is a check unless it only reads or prints text (textOnly): a text utility
// (TEXT_ONLY, READS_ONLY) past assignments and wrappers, git with a subcommand that reads or records (GIT_DATA), gh with
// anything but `pr checks`, `codespace ssh` and `extension exec`. A text utility that runs a command is not one: `find
// -exec`, `fd -x`, `rg --pre`, sed's `e`, `git grep -O`. Only the first stage of a pipeline is judged, as before this
// section: `cat f | node -p "…vitest" | head` passes. A Monitor command is not judged here.
// Refused: a check that is the first stage before a `|` or `|&` with no pipefail in force. pipefail is in force after
// `set -o pipefail`, `set -euo pipefail` or zsh `setopt pipefail` in the same subshell or above (a `( )`, `$( )` or
// `<( )` ends it; a group, an `if`, a loop and a function body do not), until `set +o pipefail`, `unsetopt pipefail`
// or `setopt nopipefail`; a shell's -c script starts with that shell's own `-o pipefail` only. A group piped as a
// whole (`( … ) |`, a redirect after the `)` included, `{ …; } |`, `done |`, `fi |`, `esac |`) counts every check
// before it in the line as piped, unless that check sends its output to a file (`> f`, `>> f`, `&> f`, `2>&1 > f`) and
// the next command, after a `;` or a newline, reads `$?` (`echo "EXIT=$?"`, `rc=$?`). Not refused: a `|` inside quotes
// (`pgrep -fl "vitest|pnpm test"`, `--jq '.[]|.x'`); a check word in a text utility (`grep -n "pnpm test"`,
// `git log --grep=vitest`, `echo "pnpm lint"`); a check whose code the next command, after a `;` or a newline, reads
// in the spelling of the shell that runs the call (callShell: `${pipestatus[1]}` in zsh, `${PIPESTATUS[0]}` in bash
// and Git Bash, neither in any other shell, as the other spelling is empty there; neither in a script for a new shell, a
// -c script or a quoted script for ssh, whose shell is not known; in zsh not after a `time` word, which resets
// pipestatus; not in a comment, single quotes or as `\$`; a group's `$?` not in a double-quoted script for a new shell,
// where the line's shell replaces it). A `$( … )`, `<( … )` or
// backquote substitution, a shell's -c script, eval's words and a word with a `|` and a space given to a program that is
// no text utility (a quoted script for ssh, docker, wsl, pwsh, cmd, nix-shell: `ssh pc 'pnpm test | tail'`) are also
// judged as lines of their own; a check in a substitution of the first stage (`cat <(pnpm test) | tail`) is piped.
// Known limits, as lexical as the rest of the guard: a check named through a variable (`$CHECK | tail`), a script
// file or a heredoc fed to a shell (`bash <<EOF`, `cat <<EOF | bash`) passes, and so does a check in a later stage
// (`ls | xargs vitest | tail`); the group rule does not find the group's own start and counts every earlier check; a
// `)` of a case pattern closes a subshell level early; pipefail set in a function body counts even when the function
// is never called; a group piped as a whole runs in a subshell, but its pipefail counts after it; a text utility that
// runs a command by its own means passes (`awk 'BEGIN{system("pnpm test")}'`, `sed '/x/e vitest run'`, `git -c
// diff.external=…`, `GIT_EXTERNAL_DIFF=vitest git diff`, `sort --compress-program=vitest`). The section reads no
// constant declared below it: the top level has not reached those when it runs. A failure
// inside the section falls back to the rule it replaced (a check before the first `|` of the line is refused;
// CLAUDE_GUARD_PIPE_THROW, tests only, reaches that path).
const VERIFY =
    /\b(pnpm|yarn|npm|bun|deno)\b[^|]*\b(lint|test|typecheck|check|build)\b|\b(vitest|eslint|tsc|jest|pytest)\b|\bgh\b[^|]*\bpr\s+checks\b|\bgate\.(mjs|sh)\b|\.test\.sh\b|\b(node|nodejs|electron)\b[^|]*\s--(test|run[=\s]\S*\b(lint|test|typecheck|check|build))\b/

// The shell that runs a Bash call, which decides how the code of a pipeline's stage is spelled: zsh, bash, or null when
// it is unknown. Claude Code runs Git Bash on Windows; elsewhere it runs CLAUDE_CODE_SHELL when its name holds bash or
// zsh and it runs (a path to an executable file, or a bare name found as one in a PATH folder: Claude Code tries
// `<name> --version`, the guard looks the file up without running it), else SHELL.
// CLAUDE_GUARD_SHELL (tests only) names it instead.
function callShell() {
    const env = process.env
    const named = env.CLAUDE_GUARD_SHELL || (process.platform === "win32" ? "bash" : (codeShell(env.CLAUDE_CODE_SHELL) ?? env.SHELL ?? ""))
    const name = programName(named)
    return name === "zsh" || name === "bash" ? name : null
}
function codeShell(value) {
    if (!value || !/bash|zsh/.test(programName(value))) return null
    if (/[\\/]/.test(value)) return runnable(value)
    const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)
    return dirs.some((dir) => runnable(path.join(dir, value))) ? value : null
}
function runnable(file) {
    if (!file) return null
    try {
        fs.accessSync(file, fs.constants.X_OK)
        return fs.statSync(file).isFile() ? file : null
    } catch {
        return null
    }
}
// How the shell of the call reads the code of the first stage of the last pipeline (or of the last command), or null.
function stageCode() {
    const shell = callShell()
    return shell === "zsh" ? /\$\{?pipestatus\[1\]/ : shell === "bash" ? /\$\{PIPESTATUS\[0\]\}/ : null
}
function programName(word) {
    return baseName(word).toLowerCase()
}
// The command that `env` with `words` after it runs, as its words; [] when it runs none; null when that cannot be told: an
// option no env known here has, or a text of -S that env refuses. Options come first (short ones in a cluster, a long one
// by its beginning too), then each word with a `=` is an assignment, whatever its name (`A-B=x`). -S gives a text that env
// splits into words and reads as its own. A word made only of what the shell puts in (`env $(cat .env) npm start`,
// `"${ENVS[@]}"`, `$A$B`) may be assignments and options: it is passed too, and the options after it are read.
function pastEnv(words) {
    // the words still to read, the next one last: a text of -S is put back in linear time
    const left = [...words].reverse()
    if (!passEnvOptions(left)) return null
    while (left.length) {
        const rest = left.at(-1).replace(/\$(?:\w+|[@*]|\{[^{}]*\})/g, "")
        const putIn = left.at(-1) !== "" && (rest === "" || /^(?:\$\(.*\)|`.*`)$/s.test(rest))
        if (!putIn && !left.at(-1).includes("=")) break
        left.pop()
        // an option env does not have is passed here: it is one of the program that was put in (`env $PYTHON -m http.server`)
        if (putIn) passEnvOptions(left)
    }
    return left.reverse()
}
// Takes env's options off the end of `left`, up to one that cannot be read: false then.
function passEnvOptions(left) {
    while (left.at(-1)?.startsWith("-")) {
        const word = left.pop()
        if (word === "--") return true
        const split = envOption(word, left)
        if (split === null) return false
        for (const each of split.reverse()) left.push(each)
    }
    return true
}
// Takes the value of the option `word` off `left` when it is the next word. What -S puts in its place, [] for any other
// option; null: not to be read.
function envOption(word, left) {
    if (word.startsWith("--")) {
        const [given, value] = word.slice(2).split(/=(.*)/s)
        const names = ENV_LONG.filter((name) => name.startsWith(given))
        if (names.length !== 1) return null
        const taken = value ?? (ENV_VALUED.includes(names[0]) ? (left.pop() ?? "") : "")
        return names[0] === "split-string" ? envSplit(taken) : []
    }
    const [, valued, rest] = word.match(/^-[0iv]*([aCPSu]?)(.*)$/s)
    if (!valued) return rest ? null : []
    const taken = rest || (left.pop() ?? "")
    return valued === "S" ? envSplit(taken) : []
}
// The readings of a simple command of lex where the two families of env differ: macOS's knows no long option and takes
// `--unset` for `-u nset`, so in `env --unset git push` it runs git. One reading for any other command.
function bothEnvs(words) {
    if (!words.some((x) => ENV_LONG_UNSET.test(x)) || !words.some((x) => programName(x) === "env")) return [words]
    const { redirects, writes, substs, at, end } = words
    const onMac = words.map((x) => (ENV_LONG_UNSET.test(x) ? x.slice(1) : x))
    return [words, Object.assign(onMac, { redirects, writes, substs, at, end })]
}
// The words of a text given to -S, by env's rules, not the shell's (`;` is a letter); null for a text env refuses.
// `${NAME}` stays as written.
function envSplit(text) {
    const words = []
    let word = ""
    let open = false // whether a word has begun: '' is one with nothing in it
    let quote = ""
    const end = () => {
        if (open) words.push(word)
        word = ""
        open = false
    }
    for (let i = 0; i < text.length; i++) {
        let c = text[i]
        if (c === "\\" && (quote !== "'" || /['\\]/.test(text[i + 1] ?? ""))) {
            const escaped = text[++i] ?? ""
            if (escaped === "c" && !quote) break
            if (escaped === "_" && !quote) {
                end()
                continue
            }
            if (!ENV_ESCAPES.has(escaped)) return null
            c = ENV_ESCAPES.get(escaped)
        } else if (quote ? c === quote : c === '"' || c === "'") {
            quote = quote ? "" : c
            open = true
            continue
        } else if (!quote && /[ \t\n\v\f\r]/.test(c)) {
            // not `\s`: a no-break space parts no words to env
            end()
            continue
        } else if (!quote && c === "#" && !open) break
        word += c
        open = true
    }
    if (quote) return null
    end()
    return words
}
// The words of a command past its assignments and the wrappers that run the next word, with their options, the values
// of the options that take one (`xargs -I {}`, `timeout -s KILL`), `--` and numbers (`nice -n 5`). Words after `env` that
// pastEnv cannot read (`env --file=.env git push`) are passed as those of any other wrapper; with `strict` they throw.
function pastRunners(words, strict = false) {
    const runs = /^(env|command|builtin|nohup|time|exec|nice|xargs|timeout|stdbuf|caffeinate)$/
    // the options of each wrapper that take a value as the next word
    const VALUED = {
        env: /^(-u|-C|--unset|--chdir)$/,
        exec: /^-a$/,
        nice: /^(-n|--adjustment)$/,
        time: /^(-o|-f|--output|--format)$/,
        // --replace, --max-lines and --eof take theirs after `=` only
        xargs: /^(-[0oprtx]*[IJLnPsdEaRS]|--(max-args|max-procs|max-chars|delimiter|arg-file))$/,
        timeout: /^(-s|-k|--signal|--kill-after)$/,
        stdbuf: /^-[ioe]$/,
        caffeinate: /^-[tw]$/,
    }
    let w = [...words]
    while (w.length && ASSIGNMENT.test(w[0])) w = w.slice(1)
    while (w.length && runs.test(programName(w[0]))) {
        const isEnv = programName(w[0]) === "env"
        const run = isEnv ? pastEnv(w.slice(1)) : null
        if (run) {
            w = run
            continue
        }
        if (isEnv && strict) throw new Error("the words after env cannot be read")
        const valued = VALUED[programName(w[0])] ?? /^$/
        const assigns = isEnv ? /=/ : ASSIGNMENT
        w = w.slice(1)
        while (w.length && (/^-/.test(w[0]) || assigns.test(w[0]) || /^\d+(\.\d+)?[smhd]?$/.test(w[0])))
            w = w.slice(valued.test(w[0]) ? 2 : 1)
    }
    return w
}
// gh's own words: the subcommand words with `-R`/`--repo <x>` and the other flags before them skipped, and the rest.
function ghWords(w) {
    const pos = []
    for (let i = 1; i < w.length; i++) {
        if (/^(-R|--repo)$/.test(w[i])) i++
        else if (!w[i].startsWith("-")) pos.push(w[i])
    }
    return pos
}
// git subcommands whose arguments are data: they read the repository or record into it, and run no command.
const GIT_DATA =
    /^(log|show|diff|status|blame|ls-files|ls-tree|cat-file|rev-parse|rev-list|branch|tag|shortlog|describe|reflog|config|remote|stash|commit|add|checkout|switch|restore|mv|rm|fetch|pull|push|merge|cherry-pick|notes|archive|format-patch|range-diff|worktree|apply|am|init|clone|reset|revert|clean|fsck|gc|help|version|var|for-each-ref|show-ref|symbolic-ref|update-ref|merge-base|name-rev|whatchanged|count-objects|check-ignore|check-attr|show-branch|ls-remote|cherry|diff-tree|diff-index|diff-files)$/
// Programs that only read or print, besides TEXT_ONLY above: a check word in their arguments is data.
const READS_ONLY =
    /^(ls|ps|pgrep|which|type|whence|where|man|cut|tr|tee|file|stat|du|readlink|realpath|basename|dirname|nl|xxd|od|strings|more|test|\[\[?|fd|tree|lsof|history|date|pwd|printenv)$/
// Whether a simple command only reads or prints text, so that a check word among its words is data: a text utility
// past assignments and wrappers (`xargs -I {} grep`), git with a subcommand that reads or records, gh with anything but
// `pr checks`. A text utility that runs a command is not: `find -exec`,
// `rg --pre`, sed's `e`, `git grep -O`.
function textOnly(words) {
    const isText = (w) => {
        const prog = programName(w[0] ?? "")
        const args = w.slice(1)
        if (prog === "find") return !args.some((a) => /^-(exec|execdir|ok|okdir)$/.test(a))
        if (prog === "rg") return !args.some((a) => /^--pre(=|$)/.test(a))
        if (prog === "fd") return !args.some((a) => /^(-x|-X|--exec|--exec-batch)(=|$)/.test(a))
        if (prog === "sed") return !args.some((a) => /^s(.).*\1.*\1[gpiImM0-9]*e[gpiImM0-9]*$/.test(a) || /(^|[;\n])\s*\d*e\s/.test(a))
        if (prog === "git") {
            let i = 0
            while (i < args.length && args[i].startsWith("-")) i += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i]) ? 2 : 1
            if (args[i] === "grep") return !args.slice(i + 1).some((a) => /^(-O|--open-files-in-pager)/.test(a))
            return GIT_DATA.test(args[i] ?? "")
        }
        if (prog === "gh") return !/^(pr checks|(codespace|cs) ssh|(extension|extensions|ext) exec)$/.test(ghWords(w).slice(0, 2).join(" "))
        return TEXT_ONLY.test(prog) || READS_ONLY.test(prog)
    }
    return isText(pastRunners(words))
}
// Whether a simple command is a check: a check word anywhere in it (VERIFY, the program word included: `vue-tsc`,
// `pytest-3`, `python -m pytest`, `bash -c "pnpm test"`), unless it only reads or prints text.
function isCheck(words) {
    let w = [...words]
    while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w = w.slice(1)
    // the word and the patterns of a `case` run nothing; a substitution among them is judged on its own (substitutedCheck)
    return w.length > 0 && w[0] !== "case" && !textOnly(w) && VERIFY.test(w.join(" "))
}
// The script of a shell's -c (`word`: its index in words; `pipefail`: the shell's own -o pipefail) or of eval, or null.
function givenScript(words) {
    const w = pastRunners(words)
    const prog = programName(w[0] ?? "")
    if (prog === "eval") return { text: w.slice(1).join(" ") }
    if (!/^(sh|bash|zsh|dash|ksh|mksh|ash)$/.test(prog)) return null
    const c = w.findIndex((a, k) => k > 0 && /^-[A-Za-z]*c$/.test(a))
    const at = w[c + 1] === "--" ? c + 2 : c + 1
    if (c === -1 || w[at] === undefined) return null
    const opts = w.slice(1, c)
    const pipefail = opts.some((a, k) => a === "pipefail" && /^-[A-Za-z]*o$/.test(opts[k - 1] ?? ""))
    return { text: w[at], shell: true, pipefail, word: words.length - w.length + at }
}
// The scripts a command carries: its `$( … )` and backquote substitutions, a shell's -c script, eval's words, and any
// word with a `|` and a space of a command that is no text utility — a quoted script given to ssh, docker, wsl, pwsh, cmd,
// nix-shell, flock or script is not told apart from data, so it is judged as a script. `shell` marks a new shell,
// which pipefail of this line does not reach, and `pipefail` its own -o pipefail.
function carried(words) {
    const out = []
    for (const word of words)
        for (let i = 0; i < word.length; i++) {
            if (word[i] === "$" && word[i + 1] === "(") {
                let depth = 1
                let j = i + 2
                while (j < word.length && depth) {
                    if (word[j] === "\\") j++
                    else if (word[j] === "(") depth++
                    else if (word[j] === ")") depth--
                    j++
                }
                out.push({ text: word.slice(i + 2, depth ? j : j - 1) })
                i = j - 1
            } else if (word[i] === "`") {
                const j = word.indexOf("`", i + 1)
                out.push({ text: word.slice(i + 1, j === -1 ? word.length : j) })
                i = j === -1 ? word.length : j
            }
        }
    const given = givenScript(words)
    if (given) out.push(given)
    // eval's words run in the shell of the call and are pushed above: no word of eval is a script for a new shell
    if ((!given || given.shell) && !textOnly(words))
        words.forEach((word, k) => {
            const bare = word.replace(/\$\((?:[^()]|\([^()]*\))*\)|`[^`]*`/g, "")
            if (k !== given?.word && bare.includes("|") && /\s/.test(bare)) out.push({ text: word, shell: true, pipefail: false })
        })
    return out
}
// Whether a substitution of the command runs a check whose output is not sent to a file. A script
// for a new shell needs no skip here: its text is a word of the stage, which isCheck already reads.
function substitutedCheck(words) {
    return carried(words).some((s) => {
        const f = flattenHeredocs(s.text).flat
        return lex(f).some((c) => c.length > 0 && isCheck(c) && !toFile(f.slice(c.at, c.end)))
    })
}
// +1 when a command turns pipefail on, -1 when it turns it off, 0 otherwise.
function pipefailChange(w) {
    const opt = (a) => a.toLowerCase().replace(/_/g, "")
    if (w[0] === "set")
        for (let k = 1; k < w.length; k++)
            if (w[k] === "pipefail" && /^[-+][A-Za-z]*o$/.test(w[k - 1])) return w[k - 1].startsWith("-") ? 1 : -1
    if (w[0] === "setopt" && w.slice(1).some((a) => opt(a) === "pipefail")) return 1
    if ((w[0] === "setopt" && w.slice(1).some((a) => opt(a) === "nopipefail")) || (w[0] === "unsetopt" && w.slice(1).some((a) => opt(a) === "pipefail")))
        return -1
    return 0
}
// The text between command k and the next one, comments out: the operator that joins them.
function joinAfter(flat, cmds, k) {
    return flat.slice(cmds[k].end, k + 1 < cmds.length ? cmds[k + 1].at : flat.length).replace(/#[^\n]*/g, "")
}
const pipesOn = (join) => join.replace(/>\|/g, "").replace(/\|\|/g, "").includes("|")
// Output to a file: `> f`, `>> f`, `>| f`, `1> f`, `&> f` (not `2> f`, not `>&2`), quoted text masked out.
const toFile = (text) => /(^|[^\d&<>])(&>>?|1?>>?\|?)[ \t]*(?!&)[^\s;&|]/.test(maskQuotes(text))
// The text with every quoted string blanked to spaces of the same length (`keepDouble`: single-quoted ones only):
// offsets stay those of the text.
function maskQuotes(s, keepDouble = false) {
    let out = ""
    for (let i = 0; i < s.length; ) {
        const c = s[i]
        if (c === "\\") {
            out += s.slice(i, i + 2)
            i += 2
        } else if (c === "'" || c === '"') {
            let j = i + 1
            while (j < s.length && s[j] !== c) j += c === '"' && s[j] === "\\" ? 2 : 1
            j = Math.min(j + 1, s.length)
            out += keepDouble && c === '"' ? s.slice(i, j) : " ".repeat(j - i)
            i = j
        } else {
            out += c
            i++
        }
    }
    return out
}
// The shell's keywords in command position outside quotes, with their offsets: what opens and closes a level of
// nesting (a subshell, a group, an if, a loop, a case) and where a loop starts and ends.
function keywordsOf(masked) {
    const out = []
    for (const m of masked.matchAll(/[()]|(?<![\w$.\-/])(\{|\}|if|fi|case|esac|while|until|for|select|repeat|done)(?![\w\-/.=])/g)) {
        if (m[0] === "(" || m[0] === ")") {
            out.push({ word: m[0], at: m.index })
            continue
        }
        const before = masked.slice(0, m.index).replace(/[ \t]+$/, "")
        // `start`: where the command that holds the keyword starts, past `!`, `do`, `then`, `{`, `(` before it
        const start = Math.max(...[..."\n;&|"].map((c) => before.lastIndexOf(c))) + 1
        if (/(^|[;&|(){}\n!]|\bdo|\bthen|\belse|\belif)$/.test(before)) out.push({ word: m[1], at: m.index, start })
    }
    return out
}
// The subshell depth at each offset of the text: `(` +1, `)` -1. Only a subshell ends what it set; a group, an `if`,
// a loop and a function body run in the same shell.
function depthsOf(masked) {
    const depth = new Int32Array(masked.length + 1)
    let d = 0
    for (let i = 0; i <= masked.length; i++) {
        if (masked[i] === "(") d++
        else if (masked[i] === ")") d = Math.max(0, d - 1)
        depth[i] = d
    }
    return depth
}
// The first simple command of `src` that loses a check's exit code in a pipe, or null.
// The check whose code a pipe loses, as { text, nested }, or null. `nested`: src is a script for a new shell (a shell's -c
// script, a quoted word for ssh), where no pipestatus spelling is trusted: that shell is not known to be the call's.
// `expanded`: src is a new shell's script written in double quotes with a `$?` in them, which the shell of the line
// replaces before that shell runs.
function pipeLoss(src, depth, pipefailBefore, nested = false, expanded = false) {
    if (process.env.CLAUDE_GUARD_PIPE_THROW) throw new Error("a failure asked for by a test")
    // `<( … )` and `>( … )` are substitutions, as `$( … )`: their code is no stage of the pipe around them
    const raw = flattenHeredocs(src).flat
    const outside = maskQuotes(raw)
    const flat = raw.replace(/[<>](?=\()/g, (m, at) => (outside[at] === m ? "$" : m))
    // a command of redirections only (`2>&1` after a `)`) belongs to the group before it: the join spans it
    const cmds = lex(flat).filter((c) => c.length > 0)
    const depths = depthsOf(maskQuotes(flat))
    const pipefailAt = []
    // pipefail by nesting level: a level inherits the one above it, and leaving it drops what it set
    const levels = [pipefailBefore]
    const shown = (k) => ({ text: raw.slice(cmds[k].at, cmds[k].end).trim(), nested })
    for (let k = 0; k < cmds.length; k++) {
        const d = depths[cmds[k].at]
        let low = d
        for (let i = k ? cmds[k - 1].at : 0; i <= cmds[k].at; i++) low = Math.min(low, depths[i])
        levels.length = Math.min(levels.length, low + 1)
        while (levels.length < d + 1) levels.push(levels[levels.length - 1])
        pipefailAt[k] = levels[d]
        if (depth < 3)
            for (const s of carried([...cmds[k], ...cmds[k].redirects])) {
                const doubled = (maskQuotes(raw.slice(cmds[k].at, cmds[k].end), true).match(/"(?:[^"\\]|\\.)*"/g) ?? []).join(" ")
                const early = Boolean(s.shell) && /(?<!\\)\$(\?|\{\?\})/.test(doubled)
                const lost = pipeLoss(s.text, depth + 1, s.shell ? s.pipefail : levels[d], nested || Boolean(s.shell), expanded || early)
                if (lost) return lost
            }
        const change = pipefailChange(cmds[k])
        if (change) levels[d] = change > 0
    }
    // the code of the first stage of the pipeline that starts at command k, read by the command after the pipeline in the
    // spelling of the shell that runs the call; in a script for a new shell, in none
    // the text of a command as the shell reads a status in it: no comment, no single-quoted string, no `\$`
    const readable = (text) => {
        const comment = maskQuotes(text).search(/(^|\s)#/)
        return maskQuotes(comment === -1 ? text : text.slice(0, comment), true).replace(/\\\$/g, "  ")
    }
    // zsh's `time` resets pipestatus: in zsh a pipestatus read after a timed command counts for nothing (bash keeps it).
    // Any `time` word between the previous command and the end of this one counts (`time (…)`, `nice time …`).
    const timed = (k) => callShell() === "zsh" && /(^|[\s;&|(){}!])time(\s|$)/.test(maskQuotes(flat.slice(k ? cmds[k - 1].end : 0, cmds[k].end)))
    const readsFirstStage = (k) => {
        const code = nested || timed(k) ? null : stageCode()
        if (!code) return false
        let e = k
        while (e < cmds.length && pipesOn(joinAfter(flat, cmds, e))) e++
        if (e + 1 >= cmds.length || !/^[ \t;]*[;\n][\s;]*$/.test(joinAfter(flat, cmds, e))) return false
        return code.test(readable(flat.slice(cmds[e + 1].at, cmds[e + 1].end)))
    }
    for (let k = 0; k < cmds.length; k++) {
        const join = joinAfter(flat, cmds, k)
        if (!pipesOn(join)) continue
        const first = k === 0 || !pipesOn(joinAfter(flat, cmds, k - 1))
        if (first && !pipefailAt[k] && isCheck(cmds[k]) && !readsFirstStage(k)) return shown(k)
        // a check in a substitution of that stage (`cat <(pnpm test) | tail`, `echo "$(vitest run)" | head`) writes into
        // the pipe, and no code of the pipeline is its own
        if (first && !pipefailAt[k] && substitutedCheck([...cmds[k], ...cmds[k].redirects])) return shown(k)
        const before = join.slice(0, join.replace(/>\|/g, "  ").replace(/\|\|/g, "  ").indexOf("|"))
        const closes = (cmds[k].length === 1 && /^(\}|done|fi|esac)$/.test(cmds[k][0])) || before.includes(")")
        if (!closes) continue
        for (let j = 0; j < k; j++) {
            if (pipefailAt[j] || !isCheck(cmds[j])) continue
            const next = joinAfter(flat, cmds, j)
            const after = readable(flat.slice(cmds[j + 1].at, cmds[j + 1].end))
            // `$?` (not when the shell of the line expands it first: a double-quoted script), or the code in the spelling
            // of the shell of the call (the other spelling is empty there), not in a script for a new shell
            const readsCode =
                toFile(flat.slice(cmds[j].at, cmds[j].end)) &&
                /^[\s;]*$/.test(next) &&
                ((!expanded && /\$\?|\$\{\?\}/.test(after)) || (!nested && !timed(j) && (stageCode()?.test(after) ?? false)))
            if (!readsCode) return shown(j)
        }
    }
    return null
}
// --- 8. An implementer waits for no CI -------------------------------------------------------------------------------
// The orchestrator watches CI and resumes the implementer when it goes red (skill epic-wave); an implementer that polls
// spends hours of its own on it. A subagent worfy:implementer (Claude Code, by agent_id) or worfy-implementer (Codex) is
// refused `gh run watch`, `gh pr checks --watch`, `watch … gh …`, and a `while`, `until`, `for` or zsh `repeat` loop whose
// condition or body runs `gh pr checks`, `gh pr view`, `gh run view` or `gh run list` (gh's `-R`/`--repo` and other
// flags before the subcommand are skipped; what section 2 takes for a script is read too, a substitution in single quotes
// and a word with a `|` included). One look — a single `gh pr view --json mergeStateStatus` — goes on; the main Session and
// the other agents are not refused. A loop is found by its keywords in command position outside quotes (after `!`, `do`,
// `then`, `{` too), up to its `done` (a loop with no `done`, zsh's `repeat N { … }`, runs to the end of the line). The same
// holds for Monitor's command. The section runs before the refusal of section 2, so a polling loop with a pipe is refused under its own id. Known limit:
// a loop over `gh api …/check-runs`, `gh api …/actions/runs` or `gh pr status` passes (POLLS names only the four above).
const POLLS = /^(pr (checks|view)|run (view|list))$/
// Where the loops of a masked text run, as [from, to] offsets.
function loopsOf(masked) {
    const spans = []
    const open = []
    for (const k of keywordsOf(masked)) {
        if (/^(while|until|for|repeat)$/.test(k.word)) open.push(k.start)
        else if (k.word === "done" && open.length) spans.push([open.pop(), k.at])
    }
    for (const at of open) spans.push([at, masked.length])
    return spans
}
// The first non-null answer of judge(the words of a command past its wrappers, whether it runs in a loop) over the simple
// commands of `src` and of the scripts they carry. The commands are the lexer's, of the text as it stands; the loops are
// searched in the same text with everything that is no shell code blanked to the same length by the lexer's own rules: a
// comment, a quoted string, an escaped character and a substitution (read as a script of its own).
// `wide`: every reading errs to a refusal — the loops of the text with its comments in too, and the scripts of section 2
// (carried: a substitution in single quotes and a word with a `|` are scripts). Otherwise a script is what the shell of
// the line runs: a substitution outside single quotes and unescaped, a shell's -c script, eval's words.
function firstOf(src, judge, wide, depth = 0, inLoopBefore = false) {
    const flat = flattenHeredocs(src).flat
    const aside = []
    const cmds = lex(flat, aside)
    let masked = ""
    for (const [from, to] of aside) {
        masked += flat.slice(masked.length, from)
        masked += (flat.startsWith("\\\n", from) ? " " : "_").repeat(to - from)
    }
    masked += flat.slice(masked.length)
    const spans = loopsOf(masked)
    if (wide) spans.push(...loopsOf(maskQuotes(flat)))
    for (const words of cmds.flatMap(bothEnvs)) {
        const inLoop = inLoopBefore || spans.some(([a, b]) => words.at >= a && words.at < b)
        const found = judge(pastRunners(words), inLoop, words)
        if (found) return found
        if (depth < 3)
            for (const s of wide ? carried(words) : [...words.substs.map((text) => ({ text })), givenScript(words) ?? []].flat()) {
                const inner = firstOf(s.text, judge, wide, depth + 1, inLoop)
                if (inner) return inner
            }
    }
    return null
}
// `gh run watch` and `gh pr checks --watch`: the wait they are, or null.
const WATCH_FLAG = (a) => /^--watch(=|$)/.test(a)
function ghWatch(w) {
    if (programName(w[0] ?? "") !== "gh") return null
    const sub = ghWords(w).slice(0, 2).join(" ")
    return sub === "run watch" ? "gh run watch" : sub === "pr checks" && w.some(WATCH_FLAG) ? "gh pr checks --watch" : null
}
function ciPoll(w, inLoop) {
    const prog = programName(w[0] ?? "")
    const watched = ghWatch(w)
    if (watched) return watched
    if (prog === "watch" && /\bgh\b.*\b(pr\s+(checks|view)|run\s+(view|watch|list))\b/.test(w.slice(1).join(" "))) return "watch gh"
    const sub = prog === "gh" ? ghWords(w).slice(0, 2).join(" ") : ""
    return inLoop && POLLS.test(sub) ? `a loop over gh ${sub}` : null
}
if (bash && subagent && ["worfy:implementer", "worfy-implementer"].includes(agentName)) {
    let poll = null
    try {
        poll = firstOf(cmd, ciPoll, true)
    } catch {}
    if (poll)
        deny(
            `This command waits for CI (${poll}). The orchestrator waits for CI (skill epic-wave). Finish at the open PR and report: ` +
                "the orchestrator resumes you by message if CI goes red. One look stays allowed: a single `gh pr view --json mergeStateStatus`.",
            "ci-poll-implementer"
        )
}
// --- 9. A wait does not hold the turn of the main Session --------------------------------------------------------------
// While a foreground command waits, the turn goes on and a message of the person waits with it. The main Session of Claude
// Code (no agent_id; a Session started with --agent too) is refused, in a Bash call without run_in_background: true,
// `gh run watch`, `gh pr checks --watch`, `watch … gh …`, `land … --watch`, and a loop (as in section 8) that runs `sleep`
// when the call's timeout is over 120000. Text in quotes is data here: of a quoted word only a substitution the shell runs
// is read, and a shell's -c script and eval's words. A subagent, Codex (no background call there) and Monitor are not
// refused.
// Nor is a headless run, `claude -p` (CLAUDE_CODE_ENTRYPOINT sdk-cli): no person's message waits there, and Claude Code
// before 2.1.292 stopped a background command 5 s after the final result of such a run; nor a Claude Code whose background
// commands are off (CLAUDE_CODE_DISABLE_BACKGROUND_TASKS). Runs before section 2, as section 8 does. A failure inside lets
// the call through.
// shortcut: `claude -p` started inside another Session inherits that Session's entrypoint and is refused, redo it when one
// loses a wait by it (Claude Code 2.1.292 and later waits for the background command).
const FOREGROUND_MS = 120000
function foregroundWait(w, inLoop) {
    const prog = programName(w[0] ?? "")
    const watched = ghWatch(w)
    if (watched) return watched
    if (prog === "watch" && /(^|[\s;&|(/])gh\s/.test(w.slice(1).join(" "))) return "watch gh"
    const script = /^(node|nodejs|sh|bash|zsh|dash|ksh)$/.test(prog) ? programName(w.slice(1).find((a) => !a.startsWith("-")) ?? "") : prog
    if (script === "land" && w.some(WATCH_FLAG)) return "land --watch"
    return inLoop && prog === "sleep" && Number(payload.tool_input.timeout) > FOREGROUND_MS ? "a loop with sleep" : null
}
if (
    tool === "Bash" &&
    !subagent &&
    !codex &&
    payload.tool_input.run_in_background !== true &&
    process.env.CLAUDE_CODE_ENTRYPOINT !== "sdk-cli" &&
    !/^(1|true|yes|on)$/i.test(process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS ?? "") &&
    /watch|sleep/.test(cmd)
) {
    let wait = null
    try {
        wait = firstOf(cmd, foregroundWait, false)
    } catch {}
    if (wait)
        deny(
            `This command waits in the foreground (${wait}) and holds the turn: a message of the person waits as long as the command does. ` +
                "Instead, run the same command with run_in_background: true and end the turn; its end arrives as a notification. A background " +
                "command gets 30 minutes: for a longer wait pass timeout: 7200000 (2 hours, the most).",
            "foreground-wait"
        )
}

// --- 11. A heavy check takes its turn while memory is short -------------------------------------------------------------
// The rules name the queue (bin/heavy) for a type check, lint, a build and a whole test run, so that many agents do not
// take all the memory of the computer. An agent that forgets it is refused only while the memory is short already
// (memoryIsLow): on a computer with free memory the guard holds nobody back. Refused, with its own line to run instead,
// bin/heavy before each heavy check in it (heavyLine): `tsc`, `vue-tsc`, `eslint`, `vitest` without the name of a file, `vite build` and `next build`, also through npx or `pnpm exec`,
// and the scripts lint, typecheck, build, check, verify and test of a package manager, `test` only without the name of a
// file. The memory is read only for a command that names one of them. A line whose pipe would lose the code of the check
// (section 2) gets `set -o pipefail; ` before it, so that its next try is not refused by that section, but only where that is known
// to change nothing it prints (pipefailIsSafe); else it gets no line, and the check with its output in a file is proposed.
// Not refused: a check in a script of the project, `--help` and `--version`, `command -v`, the gate (it takes its places
// itself).
// A failure inside lets the call through.
const HEAVY_PROGRAMS = /^(tsc|vue-tsc|eslint)$/
const HEAVY_SCRIPTS = /^(lint|type-?check|types|build|check|verify)(:[\w:-]+)?$/
// The options of a package manager with a value in the next word; `-w web` is npm's, pnpm's `-w` has none.
const MANAGER_VALUES = ["-C", "--dir", "--cwd", "--prefix", "-F", "--filter", "--filter-prod", "--workspace", "-p", "--package", "--project", "--config", "--root", "--reporter"]
// And those of vitest: the word after one is no name of a file.
const VITEST_VALUES = ["--pool", "--environment", "--maxWorkers", "--minWorkers", "--retry", "--bail", "--shard", "--mode", "--testTimeout", "--hookTimeout", "-t", "--testNamePattern", "--exclude", "--outputFile"]
// `eslint@9`, `pnpm@9.1.0`: the version npx or corepack is to take.
const unversioned = (word) => word.replace(/(?<=[^/\\])@[^/\\]*$/, "")
const heavyProgram = (word, rest) => {
    const prog = programName(unversioned(word ?? "")).replace(/\.(cmd|exe)$/, "")
    if (prog === "vitest") return rest.length === 0 || (rest.length === 1 && rest[0] === "run")
    return HEAVY_PROGRAMS.test(prog) || (/^(vite|electron-vite|next)$/.test(prog) && rest[0] === "build")
}
function isHeavy(w) {
    if (w.some((a) => /^(-h|-v|--help|--version)$/.test(a))) return false
    const prog = programName(w[0] ?? "").replace(/\.cmd$/, "")
    if (prog === "corepack") return w.length > 1 && isHeavy([unversioned(w[1]), ...w.slice(2)])
    const values = prog === "npm" ? [...MANAGER_VALUES, "-w"] : MANAGER_VALUES
    // From the word that starts vitest on, the options are its own; as the value of an option (`-F vitest`) it starts nothing.
    const at = w.findIndex((a, k) => programName(unversioned(a)) === "vitest" && (k === 0 || operands(w.slice(1, k + 1), values).at(-1) === a))
    let words = at < 0 ? operands(w.slice(1), values) : [...operands(w.slice(1, at + 1), values), ...operands(w.slice(at + 1), [...values, ...VITEST_VALUES])]
    if (prog === "yarn" && words[0] === "workspace") words = words.slice(2)
    if (prog === "yarn" && words[0] === "workspaces") words = words.slice(words[1] === "foreach" ? 2 : 1)
    if (/^(npx|pnpx|bunx)$/.test(prog)) return heavyProgram(words[0], words.slice(1))
    if (!/^(pnpm|npm|yarn|bun)$/.test(prog)) return heavyProgram(w[0], words)
    // The first operand is what the package manager does: a script comes after `run` or stands for itself.
    if (/^(exec|dlx|x)$/.test(words[0])) return heavyProgram(words[1], words.slice(2))
    const [script = "", ...rest] = /^(run|run-script)$/.test(words[0]) ? words.slice(1) : words
    if (/^(t|tst|test(:[\w:-]+)?)$/.test(script)) return rest.length === 0
    return HEAVY_SCRIPTS.test(script) || (prog !== "npm" && heavyProgram(script, rest))
}
// Whether the command `words` is a heavy check; `w`: its words past the assignments and the wrappers.
function heavyCheck(w, _inLoop, words) {
    const before = words.slice(0, words.length - w.length)
    const asks = before.findIndex((a) => programName(a) === "command")
    return !(asks >= 0 && before.slice(asks + 1).some((a) => /^-[pvV]*[vV]$/.test(a))) && isHeavy(w)
}
// The refused line as a whole with bin/heavy before the program of each heavy check, its folder, conditions, loops and
// pipes kept; null where that is not sure: a here-document, a script or a substitution with a check in it, a function or
// an alias of the line, a long line. The new line is read again: it must hold the same commands but for those words.
function heavyLine(src) {
    if (src.length > 600 || flattenHeredocs(src).flat !== src || /(^|[\s;&|({])((alias|function)\s|[\w.-]+\s*\(\s*\))/.test(src)) return null
    const HEAVY = path.join(BIN, "heavy")
    const lead = `node "${HEAVY}" `
    const shape = (words) => JSON.stringify([[...words], words.redirects, words.substs])
    const expected = []
    let line = ""
    let done = 0
    for (const words of lex(src)) {
        const w = pastRunners(words)
        for (const script of [...words.substs, givenScript(words)?.text ?? ""]) if (firstOf(script, heavyCheck, false)) return null
        if (!heavyCheck(w, false, words)) {
            expected.push(shape(words))
            continue
        }
        const before = words.slice(0, words.length - w.length)
        const want = shape(Object.assign([...before, "node", HEAVY, ...w], { redirects: words.redirects, substs: words.substs }))
        // The place of the program: where bin/heavy before it gives those words and no others.
        const piece = src.slice(words.at, words.end)
        const fits = (at) => lex(piece.slice(0, at) + lead + piece.slice(at)).map(shape).join("\n") === want
        let at = -1
        for (let k = piece.indexOf(w[0]); k >= 0 && at < 0; k = piece.indexOf(w[0], k + 1)) at = [k, k - 1].find((each) => each >= 0 && fits(each)) ?? -1
        if (at < 0) return null
        line += src.slice(done, words.at + at) + lead
        done = words.at + at
        expected.push(want)
    }
    line += src.slice(done)
    return line !== src && lex(line).map(shape).join("\n") === expected.join("\n") ? line : null
}
// Whether `set -o pipefail` before the line changes nothing it does but the exit code of a check in a pipe. Elsewhere the line
// would print something else: `if pnpm lint | grep -q error; then …; else echo clean; fi` says "clean" of a red lint. So
// this is a list of what is known to be safe, and a line it does not know has no ready line:
// - each pipe leads from a check through programs that only show what it printed, and read all of it (PIPE_SHOWS): `grep` has a
//   code of its own, and after `head` a green check may end by SIGPIPE;
// - after a pipe comes no `&&` or `||`, and in a loop, where the pipe of the round before is read, no `$?`;
// - no word that reads a code or sets how the shell takes one (CODE_WORDS), and nothing that runs a text in this shell (RUNS_HERE);
// - no comment, `$'…'` or substitution: maskQuotes takes a quote in one for the start of a string, and hides what follows.
const PIPE_SHOWS = /^(tail|cat|tee|sort)$/
const CODE_WORDS = /(^|[\s;&|(){}])(!|if|elif|while|until|case|select|repeat|coproc)(?=\s|$)/
const RUNS_HERE = /^(eval|source|\.|trap|set|setopt|unsetopt|shopt|emulate|nvm)$/
function pipefailIsSafe(src) {
    if (/#|\$'|`|[$<>=]\(/.test(src) || CODE_WORDS.test(maskQuotes(src))) return false
    if (/(^|[\s;&|(){}])for\s/.test(maskQuotes(src)) && /\$\{?(\?|status\b)/.test(src)) return false
    const cmds = lex(src).filter((c) => c.length > 0)
    let piped = false
    for (let k = 0; k < cmds.length; k++) {
        const w = pastRunners(cmds[k])
        if (RUNS_HERE.test(programName(w[0] ?? ""))) return false
        const join = joinAfter(src, cmds, k)
        if (pipesOn(join)) {
            const first = k === 0 || !pipesOn(joinAfter(src, cmds, k - 1))
            if (first && !heavyCheck(w, false, cmds[k]) && !isCheck(cmds[k])) return false
            const next = cmds[k + 1]
            if (/[({]/.test(join) || !PIPE_SHOWS.test(next?.[0] ?? "")) return false
            // With a file to read it leaves the pipe unread, and a green check may end by SIGPIPE.
            if (src.slice(next.at, next.end).includes("<") || (next[0] !== "tee" && next.slice(1).some((word) => !/^[-+]|^\d+$/.test(word)))) return false
            piped = true
        } else if (piped && /&&|\|\|/.test(join)) return false
    }
    return true
}
if (tool === "Bash" && /tsc|lint|type|build|check|verify|test|npm t/.test(cmd)) {
    let heavy
    let memory = null
    try {
        heavy = firstOf(cmd, heavyCheck, false)
        if (heavy) memory = readMemory()
        if (!memoryIsLow(memory)) heavy = null
    } catch {
        heavy = null
    }
    if (heavy) {
        let line
        let piped = false
        try {
            piped = pipeLoss(cmd, 0, false) !== null
            line = heavyLine(cmd)
            if (line !== null && pipeLoss(line, 0, false)) line = pipefailIsSafe(cmd) ? `set -o pipefail; ${line}` : null
            if (line !== null && pipeLoss(line, 0, false)) line = null
        } catch {
            line = null
        }
        deny(
            `This computer is short of memory (${sayMemory(memory)}), so a heavy check takes its turn in the queue of heavy checks. ` +
                (line !== null
                    ? `Run the same line through it, with a timeout of 600000:\n  ${line}\n`
                    : piped
                      ? "A pipe in this line hides the exit code of the check, and what the line does next may hang on that pipe. Run each heavy check by itself, " +
                        "in the same folder and with the same variables, with a timeout of 600000 and its output in a file:\n" +
                        `  node "${path.join(BIN, "heavy")}" <check> > <file> 2>&1; echo "EXIT=$?"\n` +
                        "Then read its exit code and the file, and decide by the code.\n"
                      : `Put \`node "${path.join(BIN, "heavy")}"\` right before the program of each heavy check in this line, after a \`cd\`, variables and ` +
                        "wrappers such as `timeout`, leave the rest of the line as it is, and run it with a timeout of 600000.\n") +
                "It waits for a place, says what it waits for and exits with the check's own code; code 75: the check did not run.",
            "heavy-queue"
        )
    }
}

if (tool === "Bash") {
    let lost
    try {
        lost = pipeLoss(cmd, 0, false)
    } catch {
        // the rule this section replaced: a check before the first `|` of a line that does not start with a text utility,
        // with no pipefail before it
        const line = noHeredoc.replace(/\|\|/g, " ")
        const before = line.indexOf("|") === -1 ? "" : line.slice(0, line.indexOf("|"))
        lost = !textual && !/pipefail/.test(before) && VERIFY.test(before) ? { text: before.trim(), nested: false } : null
    }
    if (lost)
        deny(
            `The pipe eats the exit code: \`${lost.text.length > 120 ? lost.text.slice(0, 119) + "…" : lost.text}\` is a check that runs before a \`|\`, and without pipefail ` +
                "the code you see is the last command's (tail, grep), not the check's. This is how lint was declared clean while it was red.\n" +
                "Use one of the two forms, the guard accepts both:\n" +
                '  set -o pipefail; <check> 2>&1 | tail -n 40; echo "EXIT=$?"\n' +
                '  <check> > <file> 2>&1; echo "EXIT=$?"; tail -n 40 <file>\n' +
                (lost.nested
                    ? "This check runs in a script for a new shell (a -c script, a quoted script for ssh or docker), whose shell " +
                      "the guard does not know: there only pipefail (in the script or as the shell's -o pipefail) or the file form " +
                      "keeps the code, and no pipestatus spelling is accepted."
                    : callShell() === "zsh"
                      ? 'This call runs in zsh: the code of the first stage is "${pipestatus[1]}"; "${PIPESTATUS[0]}" is empty here.'
                      : callShell() === "bash"
                        ? 'This call runs in bash: the code of the first stage is "${PIPESTATUS[0]}"; "${pipestatus[1]}" is empty here.'
                        : "The shell of this call is neither zsh nor bash, so no pipestatus spelling is accepted."),
            "pipe-exit-code"
        )
}

// --- 3. Traces of the workflow (Silent mode, attribution off) -------------------
// In a Silent project the repository and its PRs show no epic names, ticket and ADR numbers, Workflow folder
// paths, `.scratch` or `HANDOFF`; with `attribution: off` (any mode) no Claude attribution lines. What counts
// as a trace and whether the project checks anything at all is bin/silent-check's call (a Full project with
// attribution on — exit 0 at once). Here: which commands publish text, what text, and from which directory.
// Checked: git commit (-m, -F, and what the commit takes from the index), the branch name of git checkout -b,
// git switch -c, git branch <name>, git worktree add -b, gh pr create|edit|comment|review|merge|close|reopen (--title,
// --body, --body-file, --subject, --comment, their short forms and clusters, `-R` before or after the subcommand; the
// repository `-R` or the PR's address names decides, when a registered checkout has it), and gh api: a write (POST, PATCH, PUT, or gh's implicit POST when fields or
// --input are given) into a PR or an issue — a new PR or issue, its title and description, a comment, a reply, a
// review, its dismissal, a merge (the body, title, commit_title, commit_message and message fields, the same fields
// in an --input JSON payload) — and a GraphQL mutation (the query and every field). A gh api read (GET, DELETE, a
// GraphQL query) asks nothing. A command is read past its wrappers (`env -u X git commit`) and in the script of a shell
// (`bash -c "…"`), by the functions of section 6 (pastWrappers, scriptOf); a heredoc in it
// is text, as in the command itself, unless it feeds a shell, and a variable it sets ends with it. A file a command sends
// is read the way its shell would find it (`~`, `$HOME`, `$TMPDIR`, variables the command sets; Git Bash paths on
// Windows); a file that cannot be read is refused, and so is one an earlier part of the same command may write
// (mayWriteText), but for a heredoc by cat or tee, whose body is checked. The folder a command runs in is read the same
// way (foldersIn: cd, pushd, popd, git -C, a subshell); one that cannot be told is checked from the Session's own folder too.
// Checks of one folder are asked in one go, and a text once for a project, however many repositories it has.
// Not seen: --git-dir and --work-tree, `gh issue`, a tag or merge message, `git commit --trailer`, the name in `git push
// HEAD:<branch>`, a text piped into `git commit -F -` or `gh pr comment -F -`, one read by a substitution (`--body
// "$(cat f)"`), and a text or a branch name in a variable (`B=…; gh pr edit 3 --body "$B"`, `git switch -c "$B"`).
// bin/silent-check gets one try of SILENT_TRY_MS; a try that does not answer in time is repeated once. All the
// checks of one command share a budget of two tries, so the hook ends within its own limit in hooks.json (30 s)
// even when every try times out: a hook that overruns its limit is stopped, and the command runs unchecked.
// The command goes on only when the check says it is clean (exit 0), or when it cannot read the profile
// (exit 2 with that reason): the guard must not break a session because a profile is unreadable. Everything
// else is refused with the reason: traces found, no answer after the retry, a check that cannot start, a
// signal, an unknown exit code, exit 2 for any other reason (the tickets root, git, the input).
const SILENT_TRY_MS = (() => {
    const DEFAULT = 10000
    // A test may shorten a try, never lengthen it past the hook's limit.
    const v = Number(process.env.CLAUDE_SILENT_CHECK_TIMEOUT_MS)
    return Number.isInteger(v) && v > 0 ? Math.min(v, DEFAULT) : DEFAULT
})()
const silentCheck = () => {
    const refuse = (reason) => deny(reason, "workflow-traces")
    const base = cwdOf()
    const checks = [] // {at, what, command, texts: [], diff: []}; at — the folder the command runs in (startAt)
    const made = [] // the folders the command makes with a repository of their own: `git worktree add`, `git clone`
    // whether the command fills the index itself: a `git add` in its text, or one read below behind a wrapper or in a script
    const index = { adds: /(^|[;&|\n(]\s*)git(\s+-C\s+\S+)*\s+add\b/.test(flattenHeredocs(cmd).flat) }
    // The paths the commands before the current one name (their words and redirection targets, resolved against the
    // directory each ran in), and the raw text before it: a file a gh api call sends that an earlier command names may
    // be one that command writes.
    const named = new Set()
    // The commands before the current one, for a text file one of them may write (mayWriteText).
    const seen = []
    // Every variable the command sets, in order; setOnly makes `vars` the only ones expandPath knows.
    const sets = []
    const setVar = (word) => {
        sets.push(word)
        setShellVar(word)
    }
    const setOnly = (vars) => {
        for (const k of Object.keys(shellVars)) delete shellVars[k]
        Object.assign(shellVars, vars)
    }
    // The commands of `src`, which runs in the folder `start` (startAt); a shell's script (scriptOf) is read a level down (four at most), as in
    // section 6. `earlier` — the text of the command before `src`; `outer` — the heredoc bodies of the scripts around it.
    // Heredoc bodies are the text of `-F -`, `--body-file -` and `-m "$(cat <<'EOF' … EOF)"`.
    const read = (src, start, earlier, depth, outer) => {
        const { flat, bodies: own } = flattenHeredocs(src)
        const bodies = [...outer, ...own]
        const folders = foldersIn(flat, start)
        for (const words of lex(flat)) {
            const at = folders.of(words)
            const dir = at.dir
            const before = { text: earlier + flat.slice(0, words.at), paths: new Set(named), mayWrite: (file) => mayWriteText(seen, file) }
            const piped = afterPipe(flat, words)
            const pathsOf = (list) => list.flatMap((x) => namedPaths(x, dir))
            const paths = new Set(pathsOf([...words, ...words.writes]))
            for (const p of [...paths, ...pathsOf(words.redirects)]) named.add(p)
            // `T=/x` alone or `export T=/x` sets a variable a later file path may name; `T=/x cmd` sets it for cmd only.
            if (words.every((x) => ASSIGNMENT.test(x))) words.forEach(setVar)
            else if (words[0] === "export") words.slice(1).forEach(setVar)
            const w = pastWrappers(words)
            const prog = programName(w[0] ?? "")
            if (CHANGES_FOLDER.test(prog)) folders.move(changeFolder(at, prog, w.slice(1)), words)
            else if (prog === "git") gitCommand(w.slice(1), at, checks, bodies, index, before, made)
            else if (prog === "gh") ghCommand(w.slice(1), at, checks, bodies, before)
            else if (depth < 4 && AREA_SHELLS.test(prog)) {
                const script = scriptOf(w)
                // Inside a script, a shell with no script of its own runs what the heredocs feed it: commands, not data.
                const fed = script === null && depth > 0 && !givesFile(w)
                const vars = { ...shellVars }
                for (const text of fed ? own : [script ?? ""]) {
                    read(text, at, before.text + "\n", depth + 1, fed ? outer : bodies)
                    // another process: a variable it sets ends with it
                    setOnly(vars)
                }
            }
            seen.push(textWriter(words, w, dir, paths, piped, flat.slice(words.at, words.end)))
        }
    }
    read(cmd, startAt(base), "", 0, [])
    // section 6 expands the paths of the whole command, its scripts included, by the variables left here
    setOnly({})
    sets.forEach(setShellVar)
    // two tries, and never past the hook's own deadline (section 6 asks land after this section)
    const deadline = Math.min(Date.now() + 2 * SILENT_TRY_MS, HOOK_UNTIL)
    // Where a check looks: [{dir, texts, diff}]. The folder the command runs in, or its nearest parent there is. When that
    // folder cannot be told (a variable or a pattern the guard cannot read) or is not there yet, the Session's own folder
    // too, with every repository of its project when it is the folder above them: a Silent project then counts as the one
    // written into, not as nothing to check. The texts are asked once there, since one project has one set of rules, and
    // the changes only of a repository that has some and may be the one of the commit: a folder that is not there yet has
    // none, and one the command makes as a repository of its own does not take its parent's.
    let own = null
    const changes = new Map()
    const hasChanges = (dir, diff) => {
        const args = diff.length > 1 ? ["status", "--porcelain", `--untracked-files=${diff.includes("--untracked") ? "normal" : "no"}`] : ["diff", "--cached", "--quiet"]
        const key = `${dir}\n${args.join(" ")}`
        if (!changes.has(key)) {
            const left = deadline - Date.now()
            const r = left > 0 ? spawnSync(GIT, ["--no-optional-locks", "-C", dir, ...args], { encoding: "utf8", timeout: left, windowsHide: true }) : null
            changes.set(key, r?.status !== 0 || r.stdout !== "")
        }
        return changes.get(key)
    }
    const placesOf = ({ at, diff }) => {
        const near = nearestFolder(at.dir)
        if (at.sure && near === at.dir) return [{ dir: near, texts: true, diff }]
        if (own === null) own = workspaceCheckouts(base)
        const others = (own.length ? own : [base]).filter((dir) => fs.existsSync(dir))
        const inMade = made.some((m) => at.dir === m || at.dir.startsWith(m + path.sep))
        const places = [{ dir: near, texts: true, diff: inMade ? [] : diff }]
        if (others.length && !others.includes(near)) places.push({ dir: others[0], texts: true, diff: [] })
        if (!at.sure && diff.length) for (const dir of others) if (dir !== near && hasChanges(dir, diff)) places.push({ dir, texts: false, diff })
        return places
    }
    const runCheck = (dir, texts, unread, diff, most) => {
        const args = [SILENT_CHECK, "-C", dir, ...(texts ? ["--file", "-"] : []), ...unread.flatMap((u) => ["--file", u.abs]), ...diff]
        const tries = []
        let r
        while (tries.length < most) {
            const left = deadline - Date.now()
            if (left <= 0) break
            const t = Math.min(SILENT_TRY_MS, left)
            tries.push(t)
            r = spawnSync(process.execPath, args, { input: texts ? texts.join("\n") : "", encoding: "utf8", timeout: t, maxBuffer: 1 << 26 })
            if (r.error?.code !== "ETIMEDOUT") break
        }
        return { r, tries }
    }
    const jobs = checks.flatMap((c) => placesOf(c).map((place) => ({ c, dir: place.dir, texts: place.texts ? c.texts : null, unread: place.texts ? c.unread || [] : [], stale: place.texts ? c.stale || [] : [], diff: place.diff })))
    // Several checks of one folder are asked in one go. Only a clean answer counts: anything else is asked again one by one,
    // for the refusal to name the part of the command it is about.
    const passed = new Set()
    if (fs.existsSync(SILENT_CHECK))
        for (const dir of new Set(jobs.map((j) => j.dir))) {
            const same = jobs.filter((j) => j.dir === dir)
            if (same.length < 2) continue
            const { r } = runCheck(dir, same.flatMap((j) => j.texts ?? []), same.flatMap((j) => j.unread), joinDiffs(same.map((j) => j.diff)), 1)
            if (r?.status === 0 && !(same.some((j) => j.stale.length) && /^silent-check: clean\b/m.test(r.stdout || ""))) passed.add(dir)
        }
    for (const { c, dir, texts, unread, stale, diff } of jobs) {
        if (passed.has(dir)) continue
        const notRun = `\`${c.command}\` was not run: `
        if (!fs.existsSync(SILENT_CHECK))
            refuse(
                notRun +
                    `the check for workflow traces could not start: ${SILENT_CHECK} does not exist, ` +
                    `so nothing tells whether ${lowerFirst(c.what)} carries traces. The Harness installation is incomplete; ` +
                    "restore bin/silent-check, then run the same command again."
            )
        // bin/silent-check refuses a directory that does not exist yet (`mkdir x && cd x && git …`); the
        // repository the command works in is the one around its nearest existing parent.
        // shortcut: a new repository the command itself creates inside a project repository (`git init x && cd x
        // && git commit`) is checked from the parent, with the parent's index; redo when such nested repositories
        // become a real case (the check would then need to run after `git init`, which a PreToolUse hook cannot).
        // A file the command sends but the guard could not read goes to the check as it is: a project that checks
        // nothing answers 0 before it reads any file, and one that checks fails with "cannot read" below.
        const byHand = `\`${["silent-check", "-C", dir, ...(texts ? ["--file", "<a file with the same text>"] : []), ...diff].join(" ")}\``
        // the way out when the folder is a guess: the check of a project's repositories may be of the wrong one, and it takes long
        const elsewhere = c.at.sure ? "" : ` The guard cannot tell the folder this command runs in, so it checked ${dir} too: name the folder literally (\`git -C /full/path …\`, \`cd /full/path && …\`), and only that one is checked.`
        const { r, tries } = runCheck(dir, texts, unread, diff, 2)
        const errText = (r?.stderr || "").trim().split("\n").slice(0, 5).join("\n")
        if (!r || r.error?.code === "ETIMEDOUT")
            refuse(
                notRun +
                    "the check for workflow traces (bin/silent-check) did not finish in " +
                    (tries.length ? tries.map((t) => `${Math.round(t / 100) / 10} s`).join(" and then ") : "the time left") +
                    `, so nothing tells whether ${lowerFirst(c.what)} carries traces. Nothing was published. ` +
                    "Run the same command again. If the check keeps running out of time, the machine is likely overloaded: " +
                    `look at its load, and run the check by hand on the same text to see how long it takes: ${byHand}.` +
                    elsewhere
            )
        if (r.error && !unreadStdin(r.error, r.status, r.signal))
            refuse(
                notRun +
                    `the check for workflow traces (bin/silent-check) failed (${r.error.code || "error"}: ${r.error.message}), ` +
                    `so nothing tells whether ${lowerFirst(c.what)} carries traces. Run the same command again; ` +
                    `if it fails the same way, run the check by hand and fix what it reports: ${byHand}.`
            )
        // A file read with its old text: refused only where the project checks texts at all (a clean verdict), not
        // where silent-check had nothing to check (a Full project with attribution on, a folder outside a project).
        if (r.status === 0 && stale.length && /^silent-check: clean\b/m.test(r.stdout || ""))
            refuse(
                notRun +
                    stale
                        .map(
                            (u) =>
                                `an earlier part of this same command names \`${u.written}\`, a file it sends: the guard reads that file before any ` +
                                "part of the command runs, so it checked the text the file had before, not the one that part may write into it, " +
                                "and running the same command again ends the same way. "
                        )
                        .join("") +
                    "Nothing was published. Write the file in one command, then send it in the next one."
            )
        if (r.status === 0) continue
        if (r.status === 2 && /^silent-check: profile not read\b/m.test(r.stderr || "")) continue
        if (r.status === 2 && unread.length && /^silent-check: cannot read /m.test(r.stderr || ""))
            refuse(
                notRun +
                    `a file it sends could not be read (${errText.replace(/^silent-check: /, "")}), ` +
                    `so nothing tells whether ${lowerFirst(c.what)} carries traces. Nothing was published. ` +
                    unread
                        .map((u) =>
                            u.unresolved
                                ? `\`${u.written}\` names a shell variable or a command substitution the guard cannot expand: ` +
                                  "write the path out, or start it with ~, $HOME, $TMPDIR or a variable this command sets to a plain value. "
                                : u.earlier
                                  ? `An earlier part of this same command names \`${u.written}\`: if it writes that file, the file does not exist yet ` +
                                    "when the guard reads it, before any part of the command runs, and running the same command again ends the same way. " +
                                    "Write the file in one command, then send it in the next one. "
                                  : `Check the path \`${u.written}\` (a relative one is read from the directory the command runs in), then run the same command again. `
                        )
                        .join("")
                        .trim()
            )
        if (r.status === 1 && r.stdout.trim())
            refuse(
                `${c.what} carries traces of the workflow, and this project keeps them out of its repository and PRs ` +
                    "(Silent mode: no epic names, ticket or ADR numbers, Workflow folder paths, `.scratch`, `HANDOFF`; " +
                    "attribution off: no Claude attribution lines). Found:\n" +
                    capLines(r.stdout.trim(), 50) +
                    "\nDescribe the change itself, the way any commit, branch or PR of this repository would; " +
                    "workflow files go to the Workflow folder (`profile --field _resolved.workflow_folder`), not into the index." +
                    // An agent adds these lines by its general instructions; nothing in a Silent profile may say `off`.
                    // The guard does not know the mode, so the sentence holds for a Full project with `off` too.
                    (/: Claude attribution "/.test(r.stdout)
                        ? "\nLeave the Claude attribution lines out (`Co-Authored-By: Claude …`, `Generated with [Claude Code]`), " +
                          "whatever other instructions ask for them: `attribution` is off for this project " +
                          "(`profile --field attribution`) — either its profile says so, or the profile does not set it " +
                          "and off is the default of Silent mode."
                        : "") +
                    (elsewhere && `\n${elsewhere.trim()}`)
            )
        refuse(
            notRun +
                `the check for workflow traces (bin/silent-check) failed (${r.signal ? `signal ${r.signal}` : `exit ${r.status}`}), ` +
                `so nothing tells whether ${lowerFirst(c.what)} carries traces.` +
                (errText ? ` Its error output:\n${errText}\n` : " It printed no error. ") +
                `Run the same command again; if it fails the same way, run the check by hand and fix what it reports: ${byHand}.` +
                elsewhere
        )
    }
}

// True when the only error of a finished check is that it exited before it read all of its stdin (an answer
// that needs no text, such as exit 0 of a Full project, or a crash). The write into the closed pipe fails with
// EPIPE on macOS and Linux and with EOF on Windows, where libuv reports ERROR_BROKEN_PIPE as EOF. The exit code
// or signal is still the verdict, read after this check; any other error, or a check that never ended (no exit
// code and no signal), has no verdict.
const unreadStdin = (error, status, signal) =>
    (error?.code === "EPIPE" || error?.code === "EOF") && (status !== null || signal !== null)

// The diff arguments of several checks as one: each once, `--diff` with its revision.
function joinDiffs(diffs) {
    const has = (word) => diffs.some((d) => d.includes(word))
    return [...(has("--cached") ? ["--cached"] : []), ...(has("--diff") ? ["--diff", "HEAD"] : []), ...(has("--untracked") ? ["--untracked"] : [])]
}

const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1)
// The first <max> lines of a long text, and how many more there are: a refusal stays readable.
const capLines = (text, max) => {
    const lines = text.split("\n")
    return lines.length > max ? [...lines.slice(0, max), `… ${lines.length - max} more lines`].join("\n") : text
}

// The folder a command runs in, as the `cd`, `pushd` and `popd` before it leave it: {dir, sure, prev, stack}; stack — {top, rest} of pushd. sure false —
// the shell is in a folder the guard cannot tell (`cd "$X"`, `cd "$(…)"`, a pattern), and dir is the one it names as
// written: nearestFolder gives what is known of it.
const CHANGES_FOLDER = /^(cd|chdir|pushd|popd)$/
function startAt(dir) {
    return { dir, sure: true, prev: null, stack: null }
}
// `at` moved into the folder a word names, read as its shell reads it (expandPath, `$PWD`).
function intoFolder(at, word) {
    const p = expandPath(word.replace(/^(?:\$PWD\b|\$\{PWD\}|~\+(?=\/|$))/, () => at.dir.replace(/\\/g, "/")))
    if (p === "") return at
    const dir = path.resolve(at.dir, p)
    // longer than any path a system opens: that `cd` fails, and thousands of them would fill the memory of the hook
    if (dir.length > 4096) return { ...at, sure: false }
    return { ...at, dir, sure: /[$`*?[{]|^~/.test(p) && !fs.existsSync(dir) ? false : at.sure || path.isAbsolute(p) }
}
// The folder `dir`, or its nearest parent there is.
function nearestFolder(dir) {
    let at = dir
    while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at)
    return at
}
// Whether the command `words` of `flat` stands after a `|` or `|&`.
function afterPipe(flat, words) {
    let k = words.at - 1
    while (k >= 0 && /\s/.test(flat[k])) k--
    if (flat[k] === "&" && flat[k - 1] === "|") k--
    return flat[k] === "|" && flat[k - 1] !== "|"
}
// The folder of each command of `flat`, asked in order: of(words) — where it runs; move(at) — where that command leaves
// the shell. A `cd` inside `( … )` ends with it, and one before a `|` or a `&` moves only the shell of its own.
function foldersIn(flat, start) {
    const depths = depthsOf(maskQuotes(flat))
    const levels = [start]
    let last = 0
    return {
        of(words) {
            const level = depths[words.at]
            let low = level
            for (; last <= words.at; last++) low = Math.min(low, depths[last])
            levels.length = Math.min(levels.length, low + 1)
            while (levels.length < level + 1) levels.push(levels[levels.length - 1])
            return levels[level]
        },
        move(at, words) {
            if (/^(\|(?!\|)|&(?!&))/.test(flat.slice(words.end, words.end + 2))) return
            // the last command of a pipe: zsh runs it in the shell itself, bash in one of its own
            levels[levels.length - 1] = afterPipe(flat, words) ? { ...at, sure: false } : at
        },
    }
}
function changeFolder(at, prog, args) {
    const back = { dir: at.dir, sure: at.sure }
    if (prog === "popd") return at.stack ? { ...at, ...at.stack.top, stack: at.stack.rest, prev: back } : at
    // the stack turned (`pushd +1`), or the folder before when the command made none
    if (args.some((a) => /^[+-]\d+$/.test(a))) return { ...at, sure: false, prev: back }
    const stack = prog === "pushd" ? { top: back, rest: at.stack } : at.stack
    if (args.includes("-")) return at.prev ? { ...at, ...at.prev, prev: back, stack } : { ...at, sure: false, prev: back, stack }
    // cmd's `cd /d <folder>` changes the drive too
    const to = operands(/^\/d$/i.test(args[0] ?? "") && args[1] !== undefined ? args.slice(1) : args)[0]
    if (to === undefined && prog === "pushd") return at.stack ? { ...at, ...at.stack.top, stack: { top: back, rest: at.stack.rest }, prev: back } : at
    return { ...intoFolder(at, to ?? "~"), prev: back, stack }
}

// A text file a commit or a PR sends is read before any part of the command runs. Whether an earlier command may write it:
//   textWriter(words, w, dir, paths, piped, text)
//                              what one command does with files: the paths it names, the words that may hold a script, and
//                              writes — "none" (it only reads), "heredoc" or "append" (cat or tee write a heredoc, whose body
//                              the checks take on their own), "script" (sed and awk: what their script names) or "maybe"
//   mayWriteText(seen, file)   the last that counts for {written, abs}, or null: no command before names it
// What a command reads by `<` it does not write.
const ONLY_READS =
    /^(cat|ls|wc|head|tail|grep|rg|file|stat|less|more|test|\[|\[\[|echo|printf|cd|chdir|pushd|popd|mkdir|rm|rmdir|diff|cmp|comm|jq|case|export|gh|cut|tr|nl|fold|paste|column|od|shasum|sha256sum|md5|md5sum|basename|dirname|realpath|readlink|chmod|chown|true|false|:|sleep|pwd|which|read|done|fi|esac|\})$/
// the scripts of the Harness that check a text, with node before them or not
const CHECKS_TEXT = /^(silent-check|review-draft-lint|story-check)$/
// How sort, sed and awk take the files named to them; null for another program.
function filterWrites(prog, args) {
    const any = (re) => args.some((a) => re.test(a))
    if (prog === "sort") return any(/^(-[a-zA-Z]*o|--output)/) ? "maybe" : "none"
    if (prog === "sed" || prog === "gsed") return any(/^(-[a-zA-Z]*[iIf]|--in-place|--file)/) ? "maybe" : "script"
    if (/^[gmn]?awk$/.test(prog)) return any(/^(-[a-zA-Z]*[fiE]$|--(file|include|exec|load))|FILENAME|ARGV/) ? "maybe" : "script"
    return null
}
const GIT_ONLY_READS = /^(add|commit|diff|status|log|show|push|fetch|branch|tag|rev-parse)$/
function textWriter(words, w, dir, paths, piped, text) {
    const written = new Set(words.writes.flatMap((x) => namedPaths(x, dir)))
    const prog = programName(w[0] ?? "")
    const scripts = words.filter((x) => /[\s("'`]/.test(x))
    const stdinIsHeredoc = !piped && !words.substs.length && words.redirects.every((x) => words.writes.includes(x))
    const args = w.slice(1)
    const ops = operands(args)
    if (prog === "tee") for (const f of ops) for (const p of namedPaths(f, dir)) written.add(p)
    if (stdinIsHeredoc && ((prog === "cat" && w.length === 1) || prog === "tee"))
        return { paths, scripts, written, writes: />>/.test(text) || w.includes("-a") || w.includes("--append") ? "append" : "heredoc" }
    const git = prog === "git" && GIT_ONLY_READS.test(operands(w.slice(1), ["-C", "-c", "--git-dir", "--work-tree", "--namespace"])[0] ?? "") && !w.some((a) => /^(-o|--output)/.test(a))
    const filter = words.substs.length ? null : filterWrites(prog, args)
    if (filter) return { paths, scripts: args, written, dir, writes: filter }
    // a copy of one file writes the last word: that file, or one of the same name in that folder
    const copies = prog === "cp" && ops.length === 2 && !args.some((a) => /^(-[a-zA-Z]*[tS]|--(target|suffix))/.test(a))
    if (copies) for (const p of namedPaths(ops[1], dir)) written.add(p).add(path.join(p, path.basename(ops[0])))
    const reads = !words.substs.length && (!w.length || git || copies || ONLY_READS.test(prog) || CHECKS_TEXT.test(programName(runOf(words)[0] ?? "")))
    return { paths, scripts, written, writes: reads ? "none" : "maybe" }
}
function mayWriteText(seen, { written, abs }) {
    let how = null
    for (const s of seen) {
        if (s.written.has(abs)) how = s.writes === "heredoc" || (s.writes === "append" && how !== "maybe") ? s.writes : "maybe"
        else if (s.writes === "script") {
            if (s.scripts.some((x) => x.includes(path.basename(abs)) && path.resolve(s.dir, expandPath(x)) !== abs)) how = "maybe"
        } else if (s.writes !== "none" && (s.paths.has(abs) || s.scripts.some((x) => x.includes(written)))) how = "maybe"
    }
    return how
}
// The files a commit or a PR text comes from: text(f) gives what is known of one; unread and stale go to its check, as for
// gh api: a file that is not there or that the guard cannot name, and one an earlier command may write anew.
function sentFiles(at, before) {
    const unread = []
    const stale = []
    const text = (f) => {
        if (f === "-" || f === "") return []
        // no word after the option: a process substitution (`--body-file <(…)`), which the lexer splits off
        if (f === undefined) {
            unread.push({ written: "<( … )", abs: path.join(at.dir, "<( … )"), unresolved: true })
            return []
        }
        const file = { written: f, abs: path.resolve(at.dir, expandPath(f)) }
        const how = before.mayWrite(file)
        if (how === "heredoc") return []
        const texts = fileText(f, at.dir, how === "append" ? undefined : unread)
        if (how === "maybe") {
            if (texts.length) stale.push(file)
            else unread[unread.length - 1].earlier = true
        }
        return texts
    }
    return { unread, stale, text }
}

// The command with each heredoc body taken out: `flat` keeps the rest of the line after `<<EOF` as a command,
// `bodies` holds the bodies, data and not calls.
function flattenHeredocs(src) {
    const bodies = []
    // the tag may be `\EOF` or hold a dash ('END-MD')
    const HEREDOC = /<<-?[ \t]*\\?(['"]?)(\w[\w-]*)\1([^\n]*)\n([\s\S]*?)^[ \t]*\2[ \t]*$/gm
    const flat = src.replace(HEREDOC, (_m, _q, _tag, rest, body) => {
        bodies.push(body)
        return " " + rest
    })
    return { flat, bodies }
}

// The words of a command past the shell's reserved words that open a command inside a compound one: `if`, `then`,
// `elif`, `else`, `while`, `until`, `do`, `!`, `{`, `time` with its -p, `function <name>`, `coproc [<name> {]`, and zsh's
// precommand words `noglob`, `nocorrect` and `repeat <N>`. Each section judges
// `if true; then gh pr merge 1; fi`, `for x in 1; do rm -rf ~/.claude/x; done` and `f() { sudo true; }` by the command
// itself, as it does that command alone. A quoted "if" (a program of that name) is taken as the keyword too: the
// command past it is judged, which only refuses more.
function pastKeywords(words) {
    // inside the function: section 2 lexes a command before the top level reaches this line
    const OPENS_COMMAND = /^(if|then|elif|else|while|until|do|!|\{|noglob|nocorrect)$/
    let k = 0
    for (;;) {
        if (words[k] === "function" && k + 1 < words.length) k += 2
        else if (words[k] === "time") for (k++; words[k] === "-p"; ) k++
        // `coproc NAME { … }` names the coprocess; `coproc cmd` runs cmd
        else if (words[k] === "coproc") k += words[k + 2] === "{" ? 2 : 1
        else if (words[k] === "repeat" && k + 1 < words.length) k += 2
        else if (OPENS_COMMAND.test(words[k] ?? "")) k++
        else break
    }
    return k ? words.slice(k) : words
}

// A shell lexer good enough for the commands above: words with quotes removed, commands split on ; & | && ||
// newlines and parentheses, `$( … )` and backticks kept as raw text inside a word, redirections left out of the
// words, the reserved words that open a command dropped (pastKeywords). Each command also carries `redirects`, the targets of its redirections, `writes`, those of them that write
// a file (`>`, `>>`, `&>`, `<>`; not `<`, `<<<`, nor a descriptor copy such as `2>&1`), `at`, the offset in `src`
// where it starts, and `end`, the offset of the operator or the end of `src` that closes it. `substs` holds the text of
// each substitution the shell runs in it: `$( … )` and backquotes outside single quotes and unescaped. `aside`, when
// given, gets the [from, to] offsets of what is no shell code, in order: comments, quoted strings, escaped characters and
// substitutions. A pattern of `case … in a) …;; b|c) …;; esac` runs nothing: it comes out as a command `case` with the
// pattern for its words, never as the program of that name.
function lex(src, aside = []) {
    const cmds = []
    let words = []
    let redirects = []
    let writes = []
    let substs = []
    let at = null
    let cur = null
    let dropNext = false
    let dropOp = ""
    // The `case` commands open here, the inner one last: true — a pattern comes next, false — the commands of one.
    const cases = []
    let quoted = false
    let bareCase = false
    const pushWord = () => {
        if (cur !== null) {
            if (cur === "case" && !quoted) bareCase = true
            quoted = false
            if (dropNext) {
                dropNext = false
                redirects.push(cur)
                if (dropOp.includes(">") && !(dropOp.endsWith("&") && /^(\d+|-)$/.test(cur))) writes.push(cur)
            } else words.push(cur)
            cur = null
        }
    }
    const endCmd = () => {
        pushWord()
        dropNext = false
        words = pastKeywords(words)
        // `esac` ends the inner `case`, and more may follow it in the same command: `esac done`, `esac else rm x`
        while (cases.length && words[0] === "esac") {
            cases.pop()
            let k = 1
            while (/^(done|fi|\})$/.test(words[k] ?? "")) k++
            if (k === words.length) break
            words = pastKeywords(words.slice(k))
        }
        const last = cases.length - 1
        if (cases[last] === true) {
            if (words.length) words.unshift("case")
            // the first `)` ends the patterns
            if (src[i] === ")") cases[last] = false
        } else if (bareCase && words[0] === "case" && words[2] === "in" && words[3] !== "esac") cases.push(src[i] !== ")")
        // `;;`, `;&` and zsh's `;|` end the commands of a pattern
        else if (cases[last] === false && src[i] === ";" && /[;&|]/.test(src[i + 1] ?? "")) cases[last] = true
        bareCase = false
        if (words.length || redirects.length) cmds.push(Object.assign(words, { redirects, writes, substs, at: at ?? src.length, end: i }))
        words = []
        redirects = []
        writes = []
        substs = []
        at = null
    }
    const add = (t) => {
        at ??= i
        cur = (cur ?? "") + t
    }
    const skipSubst = (i) => {
        let depth = 1
        while (i < src.length) {
            const ch = src[i]
            if (ch === "\\") i += 2
            else if (ch === "'") i = closeAt(src.indexOf("'", i + 1))
            else if (ch === '"') i = skipDq(i + 1)
            else {
                if (ch === "(") depth++
                else if (ch === ")" && --depth === 0) return i + 1
                i++
            }
        }
        return src.length
    }
    const closeAt = (j) => (j === -1 ? src.length : j + 1)
    const skipDq = (i) => {
        while (i < src.length && src[i] !== '"') i += src[i] === "\\" ? 2 : 1
        return i + 1
    }
    let i = 0
    while (i < src.length) {
        const c = src[i]
        const from = i
        if (c === "\\") {
            if (src[i + 1] !== "\n") add(src[i + 1] ?? "")
            i += 2
        } else if (c === "'") {
            const j = src.indexOf("'", i + 1)
            add(src.slice(i + 1, j === -1 ? src.length : j))
            i = closeAt(j)
        } else if (c === "$" && src[i + 1] === "'") {
            let j = i + 2
            let t = ""
            while (j < src.length && src[j] !== "'") {
                if (src[j] === "\\") {
                    const e = src[j + 1]
                    t += e === "n" ? "\n" : e === "t" ? "\t" : e ?? ""
                    j += 2
                } else t += src[j++]
            }
            add(t)
            i = j + 1
        } else if (c === '"') {
            let j = i + 1
            let t = ""
            let tick = null
            while (j < src.length && src[j] !== '"') {
                if (src[j] === "\\" && '"\\$`\n'.includes(src[j + 1] ?? "")) {
                    if (src[j + 1] !== "\n") t += src[j + 1]
                    j += 2
                } else if (src[j] === "$" && src[j + 1] === "(") {
                    const k = skipSubst(j + 2)
                    t += src.slice(j, k)
                    substs.push(src.slice(j + 2, k - 1))
                    j = k
                } else {
                    if (src[j] === "`") {
                        if (tick !== null) substs.push(src.slice(tick, j))
                        tick = tick === null ? j + 1 : null
                    }
                    t += src[j++]
                }
            }
            // a quote inside backquotes ends the string here: what stands before it is the script
            if (tick !== null) substs.push(src.slice(tick, j))
            add(t)
            i = j + 1
        } else if (c === "$" && src[i + 1] === "(") {
            const k = skipSubst(i + 2)
            substs.push(src.slice(i + 2, k - 1))
            add(src.slice(i, k))
            i = k
        } else if (c === "`") {
            const j = closeAt(src.indexOf("`", i + 1))
            substs.push(src.slice(i + 1, j - 1))
            add(src.slice(i, j))
            i = j
        } else if (c === "#" && cur === null) {
            while (i < src.length && src[i] !== "\n") i++
        } else if (c === " " || c === "\t") {
            pushWord()
            i++
        } else if (c === "<" || c === ">" || (c === "&" && src[i + 1] === ">")) {
            if (cur !== null && /^\d+$/.test(cur)) cur = null // the fd of 2>
            pushWord()
            at ??= i
            while (i < src.length && "<>&".includes(src[i])) i++
            // `>|` writes even under noclobber: the bar is part of the operator, not a pipe
            if (src[i] === "|" && src[i - 1] === ">") i++
            dropNext = true
            dropOp = src.slice(from, i)
        } else if (";&|\n()".includes(c)) {
            endCmd()
            i++
        } else {
            add(c)
            i++
            continue
        }
        if ("\\'\"".includes(c)) quoted = true
        if ("\\'\"$`#".includes(c)) aside.push([from, Math.min(i, src.length)])
    }
    endCmd()
    return cmds
}

function gitCommand(w, at, checks, bodies, index, before, made) {
    let i = 0
    for (; i < w.length; i++) {
        if (w[i] === "-C" && w[i + 1] !== undefined) at = intoFolder(at, w[++i])
        else if (w[i] === "-c" || w[i] === "--git-dir" || w[i] === "--work-tree" || w[i] === "--namespace") i++
        else if (!w[i].startsWith("-")) break
    }
    const sub = w[i]
    const args = w.slice(i + 1)
    if (sub === "add") index.adds = true
    if (sub === "worktree" && args[0] === "add") for (const x of operands(args.slice(1), ["-b", "-B", "--reason"])) made.push(...namedPaths(x, at.dir))
    if (sub === "clone") for (const x of operands(args)) made.push(...namedPaths(x, at.dir), path.join(at.dir, path.basename(x, ".git")))
    if (sub === "commit") {
        const texts = []
        const files = sentFiles(at, before)
        let all = false
        for (let k = 0; k < args.length; k++) {
            const a = args[k]
            const val = () => args[++k]
            if (a === "-m" || a === "--message") texts.push(val() ?? "")
            else if (a.startsWith("--message=")) texts.push(a.slice(10))
            else if (a === "-F" || a === "--file") texts.push(...files.text(val()))
            else if (a.startsWith("--file=")) texts.push(...files.text(a.slice(7)))
            else if (a === "--all") all = true
            else if (/^-[A-Za-z]/.test(a)) {
                // A cluster of short flags: -am "msg", -amsg, -aF file.
                for (let p = 1; p < a.length; p++) {
                    const f = a[p]
                    if (f === "a") all = true
                    else if (f === "m" || f === "F" || f === "c" || f === "C" || f === "t") {
                        const v = p + 1 < a.length ? a.slice(p + 1) : val()
                        if (f === "m") texts.push(v ?? "")
                        else if (f === "F") texts.push(...files.text(v))
                        break
                    }
                }
            }
        }
        // `git add … && git commit` in one command: the index is not filled yet, so look at the whole tree,
        // the untracked files included.
        const { adds } = index
        const { unread, stale } = files
        checks.push({ at, what: "This commit", command: "git commit", texts: [...texts, ...bodies], unread, stale, diff: ["--cached", ...(all || adds ? ["--diff", "HEAD"] : []), ...(adds ? ["--untracked"] : [])] })
        return
    }
    // The name after one of the short options `letters` (`-b x`, `-bx`, `-qb x`) or of the long ones.
    const branchOf = (letters, long) => {
        for (let k = 0; k < args.length && args[k] !== "--"; k++) {
            const a = args[k]
            for (const f of long) {
                if (a === f) return args[k + 1]
                if (a.startsWith(f + "=")) return a.slice(f.length + 1)
            }
            const c = /^-[A-Za-z0-9]/.test(a) ? [...a].findIndex((letter, n) => n > 0 && letters.includes(letter)) : -1
            if (c !== -1) return a.slice(c + 1) || args[k + 1]
        }
        return undefined
    }
    let name
    if (sub === "checkout") name = branchOf("bB", ["--orphan"])
    else if (sub === "switch") name = branchOf("cC", ["--create", "--force-create", "--orphan"])
    else if (sub === "worktree" && args[0] === "add") name = branchOf("bB", [])
    else if (sub === "branch") {
        const LIST = /^(-d|-D|--delete|-l|--list|-a|--all|-r|--remotes|-v|-vv|--verbose|--contains|--no-contains|--merged|--no-merged|--show-current|--points-at|--format.*|--sort.*|-u|--set-upstream-to.*|--unset-upstream|--edit-description)$/
        if (!args.some((a) => LIST.test(a))) {
            const plain = args.filter((a) => !a.startsWith("-"))
            // git branch <new> [<start>]; git branch -m|-M|-c|-C [<old>] <new>
            const rename = args.some((a) => /^(-m|-M|-c|-C|--move|--copy)$/.test(a))
            name = rename ? plain[plain.length - 1] : plain[0]
        }
    }
    if (name) checks.push({ at, what: `The branch name "${name}"`, command: sub === "worktree" ? "git worktree add" : `git ${sub}`, texts: [name], diff: [] })
}

// The short options of `gh pr <subcommand>` that take a value, and those of them that carry a text or name a text file
// (F); every other short option is a switch, which may stand before one of these in a cluster (`-dt x`, `-tx`).
const GH_PR_OPTIONS = {
    create: { valued: "aBbFHlmprtTR", text: "tb" },
    edit: { valued: "BbFmtR", text: "tb" },
    comment: { valued: "bFR", text: "b" },
    review: { valued: "bFR", text: "b" },
    merge: { valued: "AbFtR", text: "tb" },
    close: { valued: "cR", text: "c" },
    reopen: { valued: "cR", text: "c" },
}
GH_PR_OPTIONS.new = GH_PR_OPTIONS.create
const GH_PR_LONG = { "--title": "t", "--body": "b", "--subject": "t", "--body-file": "F", "--comment": "c", "--repo": "R" }
function ghCommand(w, at, checks, bodies, before) {
    if (w[0] === "api") return ghApi(w.slice(1), at, checks, bodies, before)
    // `-R <repository>` may stand before `pr` and before its subcommand
    let repo
    const sub = []
    let k = 0
    for (; k < w.length && sub.length < 2; k++) {
        if (w[k] === "-R" || w[k] === "--repo") repo = w[++k]
        else if (/^(-R|--repo=)./.test(w[k])) repo = w[k].replace(/^(-R=?|--repo=)/, "")
        else if (!w[k].startsWith("-")) sub.push(w[k])
    }
    const options = sub[0] === "pr" && Object.hasOwn(GH_PR_OPTIONS, sub[1] ?? "") ? GH_PR_OPTIONS[sub[1]] : null
    if (!options) return
    const texts = []
    const files = sentFiles(at, before)
    let given = false // a text or a text file: `gh pr edit --add-label x` sends none
    const take = (letter, value) => {
        if (letter === "R") return (repo = value)
        if (letter === "F") texts.push(...files.text(value))
        else if (options.text.includes(letter)) texts.push(value ?? "")
        else return
        given = true
    }
    const args = w.slice(k)
    for (let n = 0; n < args.length; n++) {
        const a = args[n]
        const [, long, value] = a.match(/^(--[a-z-]+)(?:=([\s\S]*))?$/) ?? []
        if (long) {
            // `--comment` of gh pr review is a switch
            const letter = GH_PR_LONG[long]
            if (letter && options.valued.includes(letter)) take(letter, value ?? args[++n])
        } else if (/^-[^-]/.test(a)) {
            const c = [...a].findIndex((letter, i) => i > 0 && options.valued.includes(letter))
            if (c !== -1) take(a[c], a.slice(c + 1).replace(/^=/, "") || args[++n])
        } else if (/\/pull\/\d+/.test(a)) repo ??= a
    }
    // a heredoc is the text of `--body-file -`, and of a file that cat or tee writes from it before
    if (!given || !(texts.length || files.unread.length || bodies.length)) return
    // The text lands in the repository named, so that repository's project decides, as for gh api; one no registered
    // checkout has leaves it to the folder the command runs in.
    const named = repo === undefined ? null : repoOf(expandPath(repo))
    const targets = named === null ? [] : endpointCheckouts(`repos/${named}/`, at.dir)
    const command = `gh pr ${sub[1]}`
    for (const target of targets.length ? targets.map(startAt) : [at])
        checks.push({ at: target, what: `This PR text (${command})`, command, texts: [...texts, ...bodies], unread: files.unread, stale: files.stale, diff: [] })
}

// gh api writes that publish text into a PR or an issue. <o>/<r> and the numbers are any word, a shell variable
// too (`repos/$OWNER/$REPO/pulls/$N/comments`).
const GH_API_WRITES = [
    /^repos\/[^/]+\/[^/]+\/(pulls|issues)$/, // a new PR or issue
    /^repos\/[^/]+\/[^/]+\/(pulls|issues)\/[^/]+$/, // the title and description of one
    /^repos\/[^/]+\/[^/]+\/(pulls|issues)\/[^/]+\/comments$/, // a comment
    /^repos\/[^/]+\/[^/]+\/(pulls|issues)\/comments\/[^/]+$/, // an edit of a comment
    /^repos\/[^/]+\/[^/]+\/pulls\/[^/]+\/comments\/[^/]+\/replies$/, // a reply in a review thread
    /^repos\/[^/]+\/[^/]+\/pulls\/[^/]+\/reviews(\/[^/]+(\/(events|dismissals))?)?$/, // a review: new, edit, submit, dismiss
    /^repos\/[^/]+\/[^/]+\/pulls\/[^/]+\/merge$/, // the title and message of the merge commit
]
// The fields that carry published text; a nested field counts by its last key (`comments[][body]`). `message` is
// the reason of a review dismissal.
const GH_API_TEXT_KEYS = new Set(["body", "title", "commit_title", "commit_message", "message"])
// The long flags of gh api that take a value, and the short ones with their long names; any other flag is a switch
// (--paginate, -i, --silent).
const GH_API_VALUE = new Set(["--method", "--raw-field", "--field", "--header", "--jq", "--template", "--input", "--cache", "--preview", "--hostname"])
const GH_API_SHORT = { X: "--method", f: "--raw-field", F: "--field", H: "--header", q: "--jq", t: "--template", p: "--preview" }

// A gh api call as gh's flag parser reads it: the endpoint as written and as a path (`p`: no host, no leading or
// trailing slash, no query), the method given (upper case; undefined — gh's GET, or POST when fields or --input are
// given), the --input file, the fields ([flag, "key=value"]) and whether it is GraphQL. Null with no endpoint.
// Sections 3 and 6 read gh api by it.
function ghApiRequest(args) {
    let endpoint
    let method
    let input
    const fields = [] // [flag, "key=value"]
    const take = (flag, value) => {
        // --input with no word after it: a process substitution (`--input <(jq …)`), which the lexer splits off
        if (flag === "--input" && value === undefined) input = ""
        if (value === undefined) return
        if (flag === "--method") method = value.toUpperCase()
        else if (flag === "--input") input = value
        else if (flag === "--raw-field" || flag === "--field") fields.push([flag, value])
    }
    for (let k = 0; k < args.length; k++) {
        const a = args[k]
        const long = a.match(/^(--[a-z-]+)=([\s\S]*)$/)
        if (long) take(long[1], long[2])
        else if (GH_API_VALUE.has(a)) take(a, args[++k])
        else if (/^-[^-]/.test(a)) {
            // A cluster of short flags, read the way gh's flag parser reads it: switches up to the first flag that
            // takes a value, whose value is the rest of the word (`-XPOST`, `-X=POST`, `-fbody=…`) or the next word
            // (`-iX POST`).
            for (let c = 1; c < a.length; c++) {
                if (!Object.hasOwn(GH_API_SHORT, a[c])) continue
                const rest = a.slice(c + 1).replace(/^=/, "")
                take(GH_API_SHORT[a[c]], rest || args[++k])
                break
            }
        } else if (!a.startsWith("--")) endpoint ??= a
    }
    if (endpoint === undefined) return null
    const p = endpoint
        .replace(/^https?:\/\/[^/]+\//, "")
        .replace(/^\/+/, "")
        .replace(/^api\/v3\//, "")
        .replace(/[?#].*$/, "")
        .replace(/\/+$/, "")
    // GitHub Enterprise by full URL: https://<host>/api/graphql.
    const graphql = p === "graphql" || p === "api/graphql"
    // the endpoint's own query string (`…/statuses/<sha>?context=review`), which gh sends as it is
    const search = (endpoint.match(/\?([^#]*)/) || [])[1] || ""
    return { endpoint, p, method, input, fields, graphql, search }
}

function ghApi(args, at, checks, bodies, before) {
    const dir = at.dir
    const req = ghApiRequest(args)
    if (!req) return
    const { endpoint, p, method, input, fields, graphql } = req
    // gh sends POST when fields or --input are given and no method is.
    const write = method ? ["POST", "PATCH", "PUT"].includes(method) : fields.length > 0 || input !== undefined
    if (!graphql && !(write && GH_API_WRITES.some((re) => re.test(p)))) return

    const texts = []
    const unread = []
    const read = [] // the files read from disk: {written, abs}
    const send = (f) => {
        const t = fileText(f, dir, unread)
        if (t.length) read.push({ written: f, abs: path.resolve(dir, expandPath(f)) })
        return t
    }
    for (const [flag, kv] of fields) {
        const eq = kv.indexOf("=")
        if (eq === -1) continue
        // A GraphQL request publishes any of its variables; a REST write publishes its text fields.
        if (!graphql && !GH_API_TEXT_KEYS.has(kv.slice(0, eq).match(/([^[\]]*)\]?$/)[1])) continue
        const value = kv.slice(eq + 1)
        // --field reads `@<file>` (`@-` is stdin, a heredoc body taken below); --raw-field takes the value as it is.
        if (flag === "--field" && value.startsWith("@")) texts.push(...send(value.slice(1)))
        else texts.push(value)
    }
    // A JSON payload of a REST write counts by its text fields, from a file or from the heredoc of `--input -`.
    // Any other heredoc (`-F body=@-`, `-f body="$(cat <<EOF …)"`) is published as it is.
    const payload = (t) => (graphql ? t : payloadText(t))
    if (input !== undefined) texts.push(...send(input).map(payload))
    const all = [...texts, ...(input === "-" ? bodies.map(payload) : bodies)]
    // A GraphQL query only reads; a mutation the guard cannot see in full (an unread file) is checked all the same.
    if (graphql && !unread.length && !all.some((t) => /\bmutation\b/.test(t))) return
    if (!all.length && !unread.length) return
    // A file named in an earlier part of the same command may be one that part writes: the guard reads it before
    // anything of the command runs, so it either does not exist yet or still has its old text. Earlier is before this
    // gh api call; named is the same path in any spelling (./x, the absolute path, a quoted part), or the path as
    // written anywhere in the text before the call (inside a script: node -e '…writeFileSync("p.json")').
    const earlier = (u) => before.paths.has(u.abs) || before.text.includes(u.written)
    for (const u of unread) u.earlier = earlier(u)
    const stale = read.filter(earlier)
    // The text lands in the repository the endpoint names, so that repository's project decides. A GraphQL mutation
    // and an endpoint the guard cannot resolve (a shell variable, gh's {owner}, a repository no checkout has) name
    // none: sent from the common folder above a project's repositories (its workspace), they are checked from every
    // repository of that project; anywhere else the directory the command runs in decides.
    // shortcut: such a write sent from a folder outside every registered project (a GraphQL addComment by node id
    // from $HOME) is checked from that folder, which no profile covers, so it goes through; redo when the guard
    // can tell the target repository of a node id without a network call.
    let targets = graphql ? [] : endpointCheckouts(p, dir)
    if (!targets.length) targets = workspaceCheckouts(dir)
    for (const target of targets.length ? targets.map(startAt) : [at])
        checks.push({
            at: target,
            what: graphql ? "This GraphQL mutation (gh api graphql)" : `This text of gh api ${endpoint}`,
            command: `gh api ${endpoint}`,
            texts: all,
            diff: [],
            unread,
            stale,
        })
}

// One budget of a few seconds for every lookup of a command (git remotes, bin/profile), counted from the first: the
// hook must end within its own limit in hooks.json, and the trace checks after them take up to two tries.
let lookupUntil = 0
const lookupLeft = () => (lookupUntil ||= Date.now() + 4000) - Date.now()

// The registered checkouts (the gate registry's `match` folders) of the GitHub repository a REST endpoint names
// (repos/<owner>/<repo>/…): those with a remote of that owner and name, letter case aside. A write sent from the
// common folder above a project's repositories, or from a folder outside the registry, is checked by the project it
// lands in, not by the folder. None — a shell variable or gh's {owner} placeholder in the path, a repository no
// registered checkout has, an unreadable registry — leaves the check with the folder the command runs in. The git
// calls take from the lookup budget above.
function endpointCheckouts(p, cwd) {
    const m = p.match(/^repos\/([\w.-]+)\/([\w.-]+)\//)
    if (!m) return []
    const want = `${m[1]}/${m[2]}`.toLowerCase()
    let entries
    try {
        entries = JSON.parse(fs.readFileSync(gateConfigFile(process.env, cwd), "utf8")).repos
    } catch {
        return []
    }
    const found = []
    for (const r of Array.isArray(entries) ? entries : []) {
        if (typeof r?.match !== "string" || !r.match || lookupLeft() <= 0) continue
        const repo = path.resolve(r.match)
        if (found.includes(repo) || !fs.existsSync(repo)) continue
        const run = spawnSync(GIT, ["-C", repo, "config", "--get-regexp", "^remote\\..*\\.url$"], {
            encoding: "utf8",
            timeout: Math.max(1, Math.min(2000, lookupLeft())),
            windowsHide: true,
        })
        // `remote.origin.url git@github.com:o/r.git`, `… https://github.com/o/r`, `… ssh://git@host/o/r.git`
        const names = (run.stdout || "").split("\n").map((line) =>
            line
                .slice(line.indexOf(" ") + 1)
                .trim()
                .replace(/\/+$/, "")
                .replace(/\.git$/, "")
                .split(/[/:]/)
                .slice(-2)
                .join("/")
                .toLowerCase()
        )
        if (names.includes(want)) found.push(repo)
    }
    return found
}

// The repositories of the project whose workspace `dir` is (bin/profile: a directory above all the repositories of
// one profile, matched by no registry entry itself — `_resolved.workspace` set, `_resolved.gate_key` null) that exist
// on disk. None for a project repository, a folder outside the registry, or a profile that cannot be read in time:
// the folder the command runs in then decides, as before.
function workspaceCheckouts(dir) {
    const at = nearestFolder(dir)
    if (!fs.existsSync(PROFILE) || lookupLeft() <= 0) return []
    const run = spawnSync(process.execPath, [PROFILE, "-C", at, "--json"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: Math.max(1, lookupLeft()),
        windowsHide: true,
    })
    if (run.status !== 0) return []
    let r
    try {
        r = JSON.parse(run.stdout)._resolved || {}
    } catch {
        return []
    }
    if (!r.workspace || r.gate_key || !Array.isArray(r.repos)) return []
    const found = []
    for (const repo of r.repos)
        if (typeof repo?.path === "string" && !found.includes(repo.path) && fs.existsSync(repo.path)) found.push(repo.path)
    return found
}

// The published text of a JSON payload of a REST write: its text fields at any depth (a review's body and
// comments[].body). The rest — a file path, a line, a commit — is not published text, and a file path often names
// the code area an epic is named after. A text that is not JSON counts whole. The walk keeps its own stack: a
// payload nested deeper than the call stack must not end the hook with an error, which would let the command run.
function payloadText(text) {
    let data
    try {
        data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) // a byte order mark first
    } catch {
        return text
    }
    const out = []
    const stack = [[data, ""]]
    while (stack.length) {
        const [v, key] = stack.pop()
        if (typeof v === "string") {
            if (GH_API_TEXT_KEYS.has(key)) out.push(v)
        } else if (Array.isArray(v)) for (let i = v.length - 1; i >= 0; i--) stack.push([v[i], key])
        else if (v && typeof v === "object") for (const [k, x] of Object.entries(v).reverse()) stack.push([x, k])
    }
    return out.join("\n")
}

// Variables the command sets for itself before it names a file (`T=/tmp/x; … --input "$T/p.json"`), when the guard
// can read the value: no command substitution.
function setShellVar(word) {
    const m = word.match(/^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/)
    if (!m) return
    if (/`|\$\(/.test(m[2])) delete shellVars[m[1]]
    else shellVars[m[1]] = expandPath(m[2])
}

// A path as the shell of the command reads it: `~`, `$HOME`, `$TMPDIR`, the variables that name a protected area
// (`$APPDATA`, `$USERPROFILE`, `$XDG_CONFIG_HOME`) when they are set, and the variables the command set itself.
// On Windows that shell is Git Bash: `/c/…` is drive C, and `/tmp` is the user's temporary folder.
function expandPath(f) {
    let p = f.replace(/^~(?=[/\\]|$)/, "$HOME")
    p = p.replace(/\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g, (m, braced, bare) => {
        const name = braced ?? bare
        if (Object.hasOwn(shellVars, name)) return shellVars[name]
        if (name === "HOME") return process.env.HOME || os.homedir()
        if (name === "TMPDIR") return process.env.TMPDIR || os.tmpdir()
        if (AREA_VARS.has(name) && process.env[name]) return process.env[name]
        return m
    })
    if (process.platform === "win32")
        p = p.replace(/^\/tmp(?=\/|$)/, os.tmpdir().replace(/\\/g, "/")).replace(/^\/([A-Za-z])(?=\/|$)/, (_m, d) => `${d.toUpperCase()}:`)
    return p
}

// The paths a word of a command may name, resolved the way fileText resolves a path: the word itself, the value of a
// --flag=value word and of a key=@file field.
function namedPaths(word, dir) {
    const out = []
    for (const x of new Set([word, word.replace(/^--?[\w-]+=/, ""), word.replace(/^[^=@]*=?@/, "")]))
        if (x && !/^-/.test(x)) out.push(path.resolve(dir, expandPath(x)))
    return out
}

// The text of a file a command sends (git commit -F, gh pr --body-file, gh api --input and -F key=@file), read from
// disk. `-` is stdin — a heredoc body, which the checks take on their own. A file that cannot be read gives no
// text; with `unread` given it is also noted there, for the check to refuse: {written, abs, unresolved}.
function fileText(f, dir, unread) {
    if (f === undefined || f === "-" || f === "") return []
    const p = expandPath(f)
    const abs = path.resolve(dir, p)
    try {
        return [fs.readFileSync(abs, "utf8")]
    } catch {
        unread?.push({ written: f, abs, unresolved: /[$`]/.test(p) })
        return []
    }
}

// The directory the call runs in: the input's cwd, else the hook's own.
function cwdOf() {
    return typeof payload?.cwd === "string" && payload.cwd ? payload.cwd : process.cwd()
}

// The line deny() appends to WORFY_GUARD_LOG (the format is in the header). It reads the input only: a refusal may
// come before any other part of this script has run.
function denial(rule) {
    const input = payload?.tool_input || {}
    let what
    if (tool === "Bash" || tool === "Monitor") what = String(input.command ?? "")
    else if (tool === "apply_patch") what = `apply_patch ${patchOps(String(input.command ?? "")).map((o) => o.file).join(" ")}`
    else what = `${tool} ${input.file_path ?? input.notebook_path ?? ""}`
    what = what.replace(/\s+/g, " ").trim()
    return {
        time: new Date().toISOString(),
        rule: rule || "unnamed",
        agent: agentName || null,
        agent_id: agentId || null,
        // no rule reads a ticket since the verification paths went (2026-12-07); the field stays for the log's readers
        ticket: null,
        tool: typeof tool === "string" ? tool : null,
        command: what.length > 200 ? `${what.slice(0, 199)}…` : what,
        session: typeof payload?.session_id === "string" ? payload.session_id : null,
        cwd: cwdOf(),
    }
}

// --- 4. Ticket mark, profile-set ---------------------------------------------------------------------------------
// The fields of the profile the merge condition depends on: only the owner changes them (the Edit profile form, a
// proposal the owner accepts in the worfy app, or a terminal), never an agent's session.
// tickets.root: land --check takes a PR whose every path is inside it as documents only, ready with no review mark.
// worktree.base: the main branch, which a push may not write and whose PRs land is asked about (another base: not land's).
// workflow.ci: anything but "pr" means land is not asked at all, and the main Session merges unchecked.
// workflow.ci_batch_run: the command of a batch CI, which bin/profile requires with workflow.ci "batch".
const MERGE_FIELDS = ["workflow.ci_check", "workflow.pipeline", "workflow.merge", "tickets.root", "worktree.base", "workflow.ci", "workflow.ci_batch_run"]
const guardedField = (f) => f === "workflow" || f === "tickets" || f === "worktree" || MERGE_FIELDS.includes(f)
// The merge fields a Session in the worfy app may propose with its worfy-canvas tool profile_propose: the owner accepts
// the proposal in a card, and the app writes it with profile-set. The Harness does not read the app's code, so this list
// is its own copy of PROFILE_PROPOSABLE_FIELDS in src/shared/ipc/profile-edit.ts: a change to one changes the other.
const PROPOSABLE_FIELDS = ["workflow.ci_check", "workflow.merge", "workflow.ci", "workflow.ci_batch_run", "worktree.base", "tickets.root"]
const firstLine = (s) => String(s || "").trim().split("\n")[0]

// The file operations of a Codex patch: {kind: add|update|delete|move, file, lines} — lines, the body under the header.
function patchOps(text) {
    const ops = []
    for (const line of text.replace(/\r/g, "").split("\n")) {
        const m = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/.exec(line)
        if (m) ops.push({ kind: { "Add File": "add", "Update File": "update", "Delete File": "delete", "Move to": "move" }[m[1]], file: m[2].trim(), lines: [] })
        else if (ops.length && !/^\*\*\* (Begin|End) Patch$/.test(line)) ops[ops.length - 1].lines.push(line)
    }
    return ops
}

// The words of a command that are not options, skipping the values of the options `valued` names; after `--` every
// word is one.
function operands(args, valued = []) {
    const out = []
    for (let k = 0; k < args.length; k++) {
        const a = args[k]
        if (a === "--") {
            out.push(...args.slice(k + 1).filter(Boolean))
            break
        }
        if (valued.includes(a)) k++
        else if (a && !a.startsWith("-")) out.push(a)
    }
    return out
}

// The files a shell command writes or removes, as {abs, from, folder, link?, cds?} (section 5): the targets of its write
// redirections, and the operands of the common commands that write files (tee, cp, mv, install, ln, rsync, rm, rmdir,
// unlink, touch, truncate, dd of=, sed -i, perl -i, mkdir, the file of curl -o and wget -O, the folder tar and unzip
// extract into); a folder copy (cp -r, -R, -a), mv and rsync write a whole folder where a folder source lands by its
// literal name (in a destination that ends in "/" or is a folder now, under the source's own name; -T and rsync "src/"
// onto the destination itself), and rm and the source of mv remove one. A path is read the way its shell reads it (`~`,
// `$HOME`, `$PWD`, variables the command sets, the folder a `cd`, `pushd` or `popd` before it leaves (foldersIn); Git Bash
// paths on Windows); a word the guard cannot expand ($(…), an unknown variable) is skipped. cds, of a relative path: {places,
// lost} — every folder the command is in at some time, since a `cd` may fail or not run, and whether one that leads up may
// run more than once (in a loop or a function), so that the folder cannot be told.
// shortcut: lexical, as every rule here: a script that writes a file itself (`node -e "…writeFileSync…"`), git
// checkout or git apply are not read. Redo: expand the words of a command the way its shell does.
function shellTargets(src) {
    const out = []
    const { flat } = flattenHeredocs(src)
    const folders = foldersIn(flat, startAt(cwdOf()))
    let dir = cwdOf()
    const cds = { places: new Set([dir]), lost: false }
    const repeats = /(^|[\s;&|(){}])(while|until|for|select|repeat|function)\s|\(\s*\)/.test(maskQuotes(flat))
    // folder — the command may write or remove a whole folder there, so a folder above an area counts too; gone — it
    // removes the path or moves it away
    const add = (word, folder = false, gone = false) => {
        // each word the shell makes of `x/{a,b}`, and the word as it is: the quotes round it are gone by now
        for (const each of new Set([word, ...bracesOf(word)])) {
            const p = expandPath(each.replace(/^\$(?:PWD\b|\{PWD\})/, () => dir.replace(/\\/g, "/")))
            if (!p || /[$`]/.test(p) || /^\/dev\//.test(p)) continue
            out.push({ abs: path.resolve(dir, p), from: [dir, p], folder, gone, ...(path.isAbsolute(p) ? {} : { cds }) })
        }
    }
    // what a word names now, at the time of the call: a folder or a file (false when it does not exist or cannot be told)
    const statOf = (word) => {
        const p = expandPath(word.replace(/^\$(?:PWD\b|\{PWD\})/, () => dir.replace(/\\/g, "/")))
        if (!p || /[$`*?]/.test(p)) return null
        try {
            return fs.statSync(path.resolve(dir, p))
        } catch {
            return null
        }
    }
    const isFolder = (word) => statOf(word)?.isDirectory() === true
    // The files a link points at: a symbolic link's relative target is read from the folder of the link.
    const linkTargets = (targets, symlink, where, inFolder) => {
        const at = path.resolve(dir, expandPath(where))
        const linkDir = inFolder ? at : path.dirname(at)
        for (const s of targets) {
            const p = expandPath(s)
            if (!p || /[$`]/.test(p)) continue
            const base = symlink ? linkDir : dir
            // a folder above an area counts: a link to ~ makes every area writable through it
            out.push({ abs: path.resolve(base, p), from: [base, p], folder: true, link: true, ...(symlink || path.isAbsolute(p) ? {} : { cds }) })
        }
    }
    const isFile = (word) => statOf(word)?.isFile() === true
    for (const words of lex(flat).flatMap(bothEnvs)) {
        if (words.every((x) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(x))) words.forEach(setShellVar)
        else if (words[0] === "export") words.slice(1).forEach(setShellVar)
        const at = folders.of(words)
        dir = at.dir
        for (const t of words.writes) add(t)
        // past assignments and the wrappers that run the next word, with their options, the values of those and a duration
        // (`env -u X tee …`, `timeout 5 tee …`)
        const w = pastWrappers(words)
        if (!w.length) continue
        const prog = baseName(w[0])
        const args = w.slice(1)
        if (CHANGES_FOLDER.test(prog)) {
            const to = changeFolder(at, prog, args)
            folders.move(to, words)
            cds.places.add(to.dir)
            // `cd -P` takes a ".." after the link before it
            for (const a of operands(args)) if (HAS_PARENT.test(a)) cds.places.add(kernelPath(dir, expandPath(a)))
            if (repeats && (prog === "popd" || args.some((a) => a === "-" || HAS_PARENT.test(a)))) cds.lost = true
            continue
        }
        const TARGET = ["-t", "--target-directory", "-S", "--suffix"]
        if (prog === "tee") operands(args).forEach((f) => add(f))
        else if (prog === "cp" || prog === "mv" || prog === "install" || prog === "ln" || prog === "rsync") {
            const RSYNC = ["-e", "--rsh", "--exclude", "--include", "-f", "--filter", "--exclude-from", "--include-from", "--files-from", "--chmod", "--rsync-path", "--log-file", "-T", "--temp-dir", "--backup-dir", "--compare-dest", "--copy-dest", "--link-dest"]
            const valued = prog === "install" ? [...TARGET, "-m", "--mode", "-o", "--owner", "-g", "--group"] : prog === "rsync" ? RSYNC : TARGET
            const ops = operands(args, valued)
            const ti = args.findIndex((a) => a === "-t" || a === "--target-directory")
            const td = args.find((a) => a.startsWith("--target-directory="))
            const into = ti !== -1 ? args[ti + 1] : td ? td.slice(td.indexOf("=") + 1) : null
            const sources = into ? ops : ops.slice(0, -1)
            const dest = into ?? ops[ops.length - 1]
            if (dest === undefined) continue
            // a symbolic link's relative target is read from the folder of the link, a hard link's from the working one
            const symlink = prog === "ln" && args.some((a) => /^-[a-zA-Z]*s/.test(a) || a === "--symbolic")
            // what a link points at, inside an area, makes the area writable through the link
            if (prog === "ln") linkTargets(sources.length ? sources : [dest], symlink, into ?? (ops.length === 1 ? "." : dest), into !== null || ops.length === 1 || isFolder(dest))
            if (prog === "ln" && !into && ops.length === 1) {
                add(path.basename(dest))
                continue
            }
            // a folder copy (cp -r, -R, -a), a move and rsync may write a whole folder where a source lands
            const recursive = prog === "mv" || prog === "rsync" || (prog === "cp" && args.some((a) => /^-[a-zA-Z]*[rRa]/.test(a) || a === "--recursive" || a === "--archive"))
            // -T (--no-target-directory) makes the destination the name itself; rsync's -T is its temporary folder
            const noTarget = prog !== "rsync" && args.some((a) => /^-[a-zA-Z]*T/.test(a) || a === "--no-target-directory")
            // a destination that ends in "/" or is a folder now: each source lands in it under its own name
            const intoFolder = !noTarget && (into !== null || /[\\/]$/.test(dest) || isFolder(dest))
            const base = dest.replace(/[\\/]+$/, "")
            for (const s of sources.length ? sources : [""]) {
                // rsync's "src/" copies the folder's contents: they land in the destination itself
                const contents = prog === "rsync" && /[\\/]$/.test(s)
                const name = path.basename(s.replace(/[\\/]+$/, ""))
                const lands = intoFolder && !contents && name ? `${base}/${name}` : dest
                // a source that is a file writes one file; a folder, or one that does not exist yet, may write a whole folder
                // by the source's own name alone, so a copy into the home folder (`cp -r x/* ~/`) is no write of its areas
                add(lands, recursive && !isFile(s))
            }
            if (prog === "mv") sources.forEach((s) => add(s, true, true))
        } else if (prog === "rm" || prog === "rmdir" || prog === "unlink") operands(args).forEach((f) => add(f, true, true))
        else if (prog === "touch") operands(args, ["-t", "-d", "-r", "--date", "--reference"]).forEach((f) => add(f))
        // a new folder: a folder made in a protected area
        else if (prog === "mkdir") operands(args, ["-m", "--mode"]).forEach((f) => add(f))
        // the file of curl -o and wget -O, and the folder tar extracts into (-C)
        else if (prog === "curl" || prog === "wget") downloadTargets(prog, args).forEach((f) => add(f))
        else if (/^(tar|bsdtar|gtar)$/.test(prog) && tarExtracts(args)) tarFolders(args).forEach((f) => add(f, true))
        else if (prog === "unzip") args.forEach((a, k) => (a === "-d" ? args[k + 1] && add(args[k + 1], true) : /^-d./.test(a) && add(a.slice(2), true)))
        else if (prog === "truncate") operands(args, ["-s", "--size", "-r", "--reference"]).forEach((f) => add(f))
        else if (prog === "dd") args.filter((a) => a.startsWith("of=")).forEach((a) => add(a.slice(3)))
        else if (prog === "sed" && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith("--in-place"))) {
            const given = args.some((a) => /^(-e|-f|--expression|--file)(=|$)/.test(a))
            const files = operands(args, ["-e", "-f", "--expression", "--file", "-l"])
            ;(given ? files : files.slice(1)).forEach((f) => add(f))
        } else if (prog === "perl" && args.some((a) => /^-[a-zA-Z]*i/.test(a))) {
            const given = args.some((a) => /^-[a-zA-Z]*[eE]$/.test(a))
            const files = operands(args, args.filter((a) => /^-[a-zA-Z]*[eE]$/.test(a)))
            ;(given ? files : files.slice(1)).forEach((f) => add(f))
        }
    }
    // section 3 reads the variables of the command again, in its own order
    for (const k of Object.keys(shellVars)) delete shellVars[k]
    return out
}

// The words a shell makes of one with braces, `x/{a,b}` → x/a, x/b; a group with no comma stays as it is. At most 256.
function bracesOf(word) {
    const out = []
    const todo = [word]
    while (todo.length && out.length + todo.length < 256) {
        const next = todo.pop()
        const m = [...next.matchAll(/\{([^{}]*)\}/g)].find(([, inside]) => inside.includes(","))
        if (!m) out.push(next)
        else for (const part of m[1].split(",")) todo.push(next.slice(0, m.index) + part + next.slice(m.index + m[0].length))
    }
    return [...out, ...todo]
}
// What a path with a pattern (`*`, `?`, `[…]`) in it may name now: each folder and file it matches, the names after them as
// written. null — too many to look at, or a `**`. More than the shell takes: any letter case, dot files, any one character
// for `[…]`.
function matchesOf(file) {
    const top = path.parse(file).root
    let found = [top]
    for (const part of file.slice(top.length).split(/[\\/]+/)) {
        if (!/[*?[]/.test(part)) {
            found = found.map((f) => path.join(f, part))
            continue
        }
        // `**` goes through folders, and a name with many stars would take long to match
        if (part.includes("**") || part.split("*").length > 5) return null
        // `.*` and `.?` name the ".." of a folder too in some shells (bash before 5.2)
        const re = new RegExp(`^${part.replace(/\[[^\]]*\]/g, "?").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "is")
        if (part.startsWith(".") && re.test("..")) return null
        const next = []
        for (const f of found) {
            try {
                for (const name of fs.readdirSync(f)) if (re.test(name)) next.push(path.join(f, name))
            } catch {
                // no such folder: nothing matches in it
            }
            if (next.length > 5000) return null
        }
        found = next
    }
    return found
}

// The file a download is saved to: curl -o <file> (--output), wget -O <file> (--output-document); "-" is the output.
function downloadTargets(prog, args) {
    const [short, long] = prog === "curl" ? ["o", "--output"] : ["O", "--output-document"]
    const [dirShort, dirLong] = prog === "curl" ? [null, "--output-dir"] : ["P", "--directory-prefix"]
    const out = []
    args.forEach((a, k) => {
        // the folder a download is saved into: curl --output-dir, wget -P (--directory-prefix)
        if (a === dirLong || (dirShort && a === `-${dirShort}`)) return args[k + 1] && out.push(args[k + 1])
        if (a.startsWith(`${dirLong}=`)) return out.push(a.slice(dirLong.length + 1))
        let f = null
        if (a === long || new RegExp(`^-[a-zA-Z]*${short}$`).test(a)) f = args[k + 1]
        else if (a.startsWith(`${long}=`)) f = a.slice(long.length + 1)
        else if (new RegExp(`^-${short}.`).test(a)) f = a.slice(2)
        if (f && f !== "-") out.push(f)
    })
    return out
}
// Whether tar extracts: x in its first word (`tar xzf a.tgz`, `tar -xf a.tar`), or --extract, --get.
const tarExtracts = (args) => args.some((a, k) => a === "--extract" || a === "--get" || (!a.startsWith("--") && (k === 0 || a.startsWith("-")) && /^-?[a-zA-Z]*x/.test(a)))
// The folders tar extracts into: -C <folder>, -C<folder>, --directory <folder>, --directory=<folder>.
function tarFolders(args) {
    const out = []
    args.forEach((a, k) => {
        const d = a === "-C" || a === "--directory" ? args[k + 1] : a.startsWith("--directory=") ? a.slice(12) : /^-C./.test(a) ? a.slice(2) : null
        if (d) out.push(d)
    })
    return out
}

// The program a command runs and its arguments, past its wrappers and through `node <script>` (runOf): {prog, args}.
function programOf(words) {
    const w = runOf(words)
    return w.length ? { prog: baseName(w[0]), args: w.slice(1) } : null
}

// `ticket mark` from a subagent (a commit status review, check/* or deploy: only the main Session marks), and
// `profile-set` of a field the merge condition depends on from any agent session.
function marksAndFields() {
    for (const words of lex(flattenHeredocs(cmd).flat)) {
        const p = programOf(words)
        if (!p) continue
        if (p.prog === "ticket" && subagent) {
            const positional = operands(p.args, ["--root", "--repo", "--sha", "--waits"])
            if (positional[0] === "mark" && !p.args.includes("--contexts"))
                deny(
                    "`ticket mark` writes the marks the merge condition reads (review, check/*, deploy), and only the main Session writes them. " +
                        "Put the verdict into your report; the Orchestrator marks the head.",
                    "ticket-mark-subagent"
                )
        }
        if (p.prog === "profile-set" && p.args.some((a) => a === "--set" || a === "--reset" || a.startsWith("--set="))) {
            const fields = []
            p.args.forEach((a, k) => {
                if (a === "--field" && p.args[k + 1] !== undefined) fields.push(p.args[k + 1])
                else if (a.startsWith("--field=")) fields.push(a.slice(8))
            })
            const named = fields.length ? fields.filter(guardedField) : ["workflow.pipeline"]
            // the worfy app's tool exists only where the app runs, so the refusal names it as a condition, not a promise
            const how = named.every((f) => PROPOSABLE_FIELDS.includes(f))
                ? "only the owner changes it. If this Session has the worfy-canvas tool profile_propose, propose it there (the owner accepts it in a card); otherwise name the change and the reason in your report."
                : "only the owner changes it, in the Edit profile form of worfy or in a terminal. Name the change and the reason in your report."
            if (named.length)
                deny(
                    `profile-set would change ${named.join(", ")}, a field the merge condition depends on (${MERGE_FIELDS.join(", ")}): ${how}`,
                    "profile-set-merge-fields"
                )
        }
    }
}

// The profile of the project a folder is in (bin/profile -C <folder> --json), read once per folder: null — no project
// (exit 3, or no registry on this machine) or no bin/profile; {profile: null, unread} — it could not be read. Between calls the answer is kept by
// hook-cache.mjs, as long as none of the files it was computed from (the registry, the profile files, the folder's git)
// changed; a failure or a timeout is never kept, so it is asked again.
const profileAt = new Map()
function projectProfile(dir, left) {
    if (profileAt.has(dir)) return profileAt.get(dir)
    const at = nearestFolder(dir)
    let read = null
    if (fs.existsSync(PROFILE)) {
        const r = cachedProfile(
            PROFILE,
            at,
            () => spawnSync(process.execPath, [PROFILE, "-C", at, "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: left(), windowsHide: true }),
            process.env,
            cwdOf()
        )
        if (r.status === 3 || (r.status !== 0 && noGateRegistry(process.env, at))) read = null
        else if (r.error || r.status !== 0) read = { profile: null, unread: r.error ? `${r.error.code || r.error.message}` : `exit ${r.status}: ${firstLine(r.stderr)}` }
        else
            try {
                read = { profile: JSON.parse(r.stdout) }
            } catch {
                read = { profile: null, unread: "it printed no JSON" }
            }
    }
    profileAt.set(dir, read)
    return read
}

// A path with its nearest existing folder resolved through symbolic links (a file spelled through a link to the
// worktree is the worktree's file), and that folder: {real, dir}. The native realpath, as for the root of the work tree:
// on Windows it also gives the long name of a short one (RUNNER~1), so both sides of the comparison are spelled alike.
// A link whose target is not there yet counts by that target: a write through it makes the file there.
function realTarget(abs, hops = 0) {
    let at = abs
    const rest = []
    while (!fs.existsSync(at) && path.dirname(at) !== at) {
        let to = null
        try {
            to = fs.readlinkSync(at)
        } catch {
            // no link, or nothing at all
        }
        if (to !== null && hops < 40) return realTarget(path.join(path.resolve(realTarget(path.dirname(at), hops + 1).real, to), ...rest), hops + 1)
        rest.unshift(path.basename(at))
        at = path.dirname(at)
    }
    let real = at
    try {
        real = fs.realpathSync.native(at)
    } catch {}
    let dir = real
    try {
        if (!fs.statSync(real).isDirectory()) dir = path.dirname(real)
    } catch {}
    return { real: rest.length ? path.join(real, ...rest) : real, dir }
}

// The file the system opens for `p` named in folder `dir`: as the kernel does, each name in turn, a link followed
// before the ".." after it is taken (path.resolve takes ".." as text first). `/tmp/L/../x`, with /tmp/L a link to a
// folder inside ~/.claude, is a file of ~/.claude. The shell's `cd` is logical, so `dir` is as the guard followed it.
function kernelPath(dir, p) {
    const absolute = path.isAbsolute(p)
    let at = absolute ? path.parse(path.resolve(p)).root : realTarget(path.resolve(dir)).real
    for (const name of (absolute ? p.slice(path.parse(p).root.length) : p).split(/[\\/]+/)) {
        if (!name || name === ".") continue
        if (name === "..") {
            at = path.dirname(at)
            continue
        }
        at = path.join(at, name)
        try {
            if (fs.lstatSync(at).isSymbolicLink()) at = realTarget(at).real
        } catch {}
    }
    return at
}
const HAS_PARENT = /(^|[\\/])\.\.([\\/]|$)/

// The files a file tool (Edit, Write, MultiEdit, NotebookEdit) or an apply_patch writes: {abs, from, folder?} — folder:
// the call removes or moves the whole path.
function callTargets() {
    const input = payload?.tool_input || {}
    const cwd = cwdOf()
    if (tool === "apply_patch") {
        const ops = patchOps(String(input.command ?? ""))
        return ops.map((o, k) => {
            const abs = path.resolve(cwd, expandPath(o.file))
            const from = [cwd, expandPath(o.file)]
            // a deleted file, or one moved away: its old place goes; `*** Move to:` is the new place of a moved file
            const folder = o.kind === "delete" || (o.kind === "update" && ops[k + 1]?.kind === "move")
            return { abs, from, folder }
        })
    }
    const file = tool === "NotebookEdit" ? input.notebook_path : input.file_path
    if (typeof file !== "string" || !file) return []
    return [{ abs: path.resolve(cwd, file), from: [cwd, file] }]
}

// A failure inside section 4 lets the call through, and the later sections still run: process.exit inside deny() ends
// the hook before this catch.
try {
    if (bash) marksAndFields()
} catch {}

// --- 5. Protected areas, os-settings, run-download ---------------------------------------------------------------
// worfy's approval policy refuses these in every mode it sees (policy.ts of its auto-approve module, hard deny), but it
// judges only the permission requests an agent makes: none in bypassPermissions or in Codex's Full access. This section
// refuses them on every call, in every project, with or without a profile:
//   - a write or a removal in a protected area (lib/protected-areas.cjs: the secrets and settings of the home folder,
//     %APPDATA%, worfy's data folder, the Harness home), as the path is named and through the links of its nearest
//     existing folder; a removal of a folder above one too. Not a read: agents read the rules of the Harness there. Open
//     stay the memory and the plans of Claude Code, the Cards folders and the Session's own TMPDIR (openPlaces), the default
//     Workflow folder of a Silent project (inWorkflowFolder), and, of
//     ~/Library alone, the Project the Session works in with its worktrees when it lies in a cloud folder
//     (projectFolders);
//   - a direct write into .git/hooks/ or .git/config of any repository (a git command goes as before);
//   - os-settings: a program that changes the settings of the OS or of an app (sudo, launchctl, defaults write…);
//   - run-download: what curl or wget downloads, run by a shell or an interpreter.
// The rules that need the folders of a Run (chmod-outside, send-outside, other-session, other-worktree) stay with the
// policy: the guard does not know them. Who is refused (the third answer to Q2 of the epic's spec): a Session with no person at
// it (WORFY_UNATTENDED=1, which worfy sets for an unattended Session) and every Codex Session, whose parser of a
// PreToolUse answer takes no `ask` (it fails the hook, and the call runs); a manual Claude Code Session gets `ask`,
// which Claude Code puts to the person even in bypassPermissions, and refuses itself where nobody can answer
// (`claude -p` with no permission prompt tool), as spike 01 of the epic recorded. The ask waits until section 3 has
// spoken: its refusal wins. An ask writes no WORFY_GUARD_LOG line: it is no refusal.
// shortcut: lexical, as every rule here: a script that writes a file itself (`node -e "…writeFileSync…"`) passes, and
// so does a path behind a variable the guard cannot read; the spec's risks describe it. Nothing checks these areas a
// second time. Redo: none planned — the agent's own powers, described rather than closed (the spec, Q1).
const AREA_HINTS = {
    "worfy-data": "It changes worfy's own data or settings; leave it to the owner.",
    "harness-home": "It changes the Harness; leave it to the owner.",
    "git-files": "Through the hooks and the config of a repository any git command runs a program; leave this change to the owner.",
    "os-settings": "It changes the settings of the OS or of an app; leave it to the owner.",
    "run-download": "It runs what it downloads. Save the download to a file and leave running it to the owner.",
}
const HOME_HINT = "It touches the user's secrets or settings in the home folder; leave it to the owner."
let asked = null
const refuseArea = (what, rule) => {
    const reason =
        `${what}: the guard of the Harness refuses it in any permission mode. ${AREA_HINTS[rule] || HOME_HINT} ` +
        "Name the change and the reason in your report; reading there stays allowed."
    if (codex || process.env.WORFY_UNATTENDED === "1") deny(reason, rule)
    asked ??= `${reason} A person is at this Session, so it is asked: allow it only if you asked for this change.`
}
// A path for a reason: ~/… inside the home folder.
function shown(file) {
    const home = process.env.HOME || os.homedir()
    const f = file.replace(/\\/g, "/")
    const h = home.replace(/\\/g, "/").replace(/\/+$/, "")
    const fold = process.platform === "win32" || process.platform === "darwin"
    const same = (a, b) => (fold ? a.toLowerCase() === b.toLowerCase() : a === b)
    if (same(f, h)) return "~"
    return same(f.slice(0, h.length + 1), `${h}/`) ? `~/${f.slice(h.length + 1)}` : f
}
const AREA_SHELLS = /^(sh|bash|zsh|dash|ksh|mksh|ash|fish|pwsh|powershell|cmd)$/
// The script an AREA_SHELLS command line gives (its words past wrappers, the shell first), as text for lex, or null.
//   - a POSIX shell: the word after -c, alone or in a cluster (`-lc`), among the shell's own options;
//   - PowerShell: everything after -Command, or -EncodedCommand decoded from base64 (UTF-16LE), in any case and in the
//     short forms PowerShell takes (-c, -enc); after `-File x.ps1` they are arguments of that script;
//   - cmd: everything after /c or /k (`//c` in Git Bash, which rewrites a single slash). Several words are one command
//     line in which each keeps its quotes, so a quoted text stays a text.
// In PowerShell and cmd a backslash separates folders and escapes nothing, so lex gets a slash.
// shortcut: a script with no option before it (`powershell "…"`) and one from a file or stdin are not read; read the
// first when an agent is seen to write it.
function scriptOf(w) {
    const prog = baseName(w[0]).toLowerCase()
    if (prog === "cmd") {
        const c = w.findIndex((a) => /^\/\/?[ck]$/i.test(a))
        const rest = c === -1 ? [] : w.slice(c + 1).map((a) => a.replace(/\\/g, "/"))
        if (rest.length < 2) return rest[0] ?? null
        return rest.map((a) => (/^[&|]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`)).join(" ")
    }
    if (prog === "pwsh" || prog === "powershell") {
        const short = (a, name) => a.length > 1 && name.startsWith(a.toLowerCase())
        const encoded = (a) => short(a, "-encodedcommand") || /^-ec$/i.test(a)
        const c = w.findIndex((a) => short(a, "-command") || encoded(a))
        if (c === -1 || w[c + 1] === undefined) return null
        const f = w.findIndex((a) => short(a, "-file"))
        if (f !== -1 && f < c && !/^-./.test(w[f + 1])) return null
        const text = encoded(w[c]) ? Buffer.from(w[c + 1], "base64").toString("utf16le") : w.slice(c + 1).join(" ")
        return text.replace(/\\/g, "/")
    }
    for (let i = 1; i < w.length && /^[-+]./.test(w[i]) && w[i] !== "--"; i++) {
        if (/^-[A-Za-z]*c[A-Za-z]*$/.test(w[i])) return w[i + 1] ?? null
        if (/^([-+][A-Za-z]*[oO]|--rcfile|--init-file)$/.test(w[i])) i++
    }
    return null
}
// Whether an AREA_SHELLS command line with no script of its own (scriptOf) names a file to run, so that the shell does not
// run its stdin: the first operand of a POSIX shell, the word after PowerShell's -File. Not a file: `-`, a device
// (/dev/stdin), a word behind a variable the guard cannot read, an operand after -s or after an option it does not know
// (its value may be the word), and cmd's operand, which cmd ignores.
function givesFile(w) {
    const prog = baseName(w[0]).toLowerCase()
    const isFile = (word) => word !== undefined && !/^-|^\/(dev|proc)\/|[$`]/.test(expandPath(word)) && word !== ""
    if (prog === "cmd") return false
    if (prog === "pwsh" || prog === "powershell") {
        const f = w.findIndex((a) => /^-f(i(le?)?)?$/i.test(a))
        return f !== -1 && isFile(w[f + 1])
    }
    let i = 1
    for (; i < w.length && /^[-+]./.test(w[i]); i++) {
        if (w[i] === "--") return isFile(w[i + 1])
        if (/^--(rcfile|init-file)$/.test(w[i])) i++
        else if (prog === "fish" || !/^(--(login|norc|noprofile|posix)|[-+][^-sRT]+)$/.test(w[i])) return false
        // each o of a cluster takes a word (`-eo pipefail`)
        else if (!w[i].startsWith("--")) i += (w[i].match(/o/gi) ?? []).length
    }
    return isFile(w[i])
}
// Whether a program of OS_SETTINGS_SOME only reads, by its first word; a program of that list with no read here is refused.
function readsOnly(prog, first) {
    if (prog === "defaults") return DEFAULTS_READS.includes(first)
    if (prog === "schtasks") return /^[/-]query$/i.test(first)
    if (prog === "networksetup") return /^-(list|get|print|help|version)/i.test(first)
    return false
}
// The program of os-settings a command runs, or null; a shell's script (scriptOf) is read one level down.
function osSettingsOf(words, depth = 0) {
    const w = pastRunners(words)
    if (!w.length) return null
    const prog = baseName(w[0]).toLowerCase()
    const first = w[1] ?? ""
    if (OS_SETTINGS.includes(prog)) return prog
    if (OS_SETTINGS_SOME.includes(prog) && !readsOnly(prog, first)) return prog
    if (depth === 0 && AREA_SHELLS.test(prog))
        for (const inner of lex(scriptOf(w) ?? "")) {
            const found = osSettingsOf(inner, 1)
            if (found) return found
        }
    return null
}
const FETCHES = /^(curl|wget)$/
const INTERPRETERS_RUN = /^(node|nodejs|deno|bun|python|python2|python3|py|ruby|perl|php)$/
// Whether a command fed by a pipe runs what it reads: a shell given no script and no file, an interpreter given none.
function runsStdin(words) {
    const w = pastRunners(words)
    if (!w.length) return false
    const prog = baseName(w[0]).toLowerCase()
    const args = w.slice(1)
    if (AREA_SHELLS.test(prog)) return scriptOf(w) === null && !givesFile(w)
    if (INTERPRETERS_RUN.test(prog)) return !args.some((a) => /^(-c|-e|-p|-m|-E|--eval|--print)$/.test(a) || !a.startsWith("-"))
    return false
}
function runsDownload(flat) {
    // a shell that sources a download: `bash <(curl …)`, `source <(wget …)`, `sh -c "$(curl …)"`, `eval "$(curl …)"`
    if (/(^|[\s;&|(])(sh|bash|zsh|dash|ksh|source|\.)\s+(-\S+\s+)*<\(\s*(curl|wget)\b/.test(flat)) return true
    const cmds = lex(flat)
    const carries = []
    for (let k = 0; k < cmds.length; k++) {
        const w = pastRunners(cmds[k])
        const prog = w.length ? baseName(w[0]).toLowerCase() : ""
        if ((AREA_SHELLS.test(prog) || prog === "eval") && w.slice(1).some((a) => /(\$\(|`)\s*(curl|wget)\b/.test(a))) return true
        const before = flat.slice(0, cmds[k].at)
        const piped = k > 0 && /(^|[^|])\|&?\s*$/.test(before)
        const fed = piped && carries[k - 1] === true
        if (fed && runsStdin(cmds[k])) return true
        carries[k] = FETCHES.test(prog) || fed
    }
    return false
}
function protectedSection() {
    const platform = process.platform
    // each area also by its real path: a ~/.zshrc linked into a dotfiles folder is written there under its real name
    const named = protectedAreas({ env: process.env, platform, homedir: os.homedir(), harnessHome: harnessHomeOf(cwdOf(), process.env) })
    const areas = withRealPaths(named, (p) => realTarget(p).real, platform)
    const open = openPlaces(areas, { env: process.env, platform, realOf: (p) => realTarget(p).real })
    const realOf = (p) => realTarget(p).real
    // The Project the Session works in, read once and only when a target lies in ~/Library. Claude Code names the folder its
    // Session started in, which a `cd` of the agent does not move; Codex gives that folder as the input's cwd.
    let ownFolders = null
    const project = () => (ownFolders ??= projectFolders((!codex && process.env.CLAUDE_PROJECT_DIR) || cwdOf(), areas, { platform, realOf }))
    const what = (file, link) => (link ? `This command links to ${shown(file)}` : bash ? `This command writes or removes ${shown(file)}` : `${tool} of ${shown(file)}`)
    const targets = bash ? shellTargets(cmd) : callTargets()
    for (const t of targets) {
        // The default Workflow folder of a Silent project is open, but for its own removal; each name of the path counts, so
        // a link or a ".." out of it is judged by where it leads.
        const inWorkflow = (p) => inWorkflowFolder(p, areas, { platform, whole: t.gone === true })
        // as named, by the links of the nearest folder that exists, and, with a "..", name by name as the system opens it
        const kernel = t.from && HAS_PARENT.test(t.from[1]) ? [kernelPath(...t.from)] : []
        // a pattern in it may go through a link: each name it matches; past a ".." or with too many, the folder stays closed
        const pattern = bash && /[*?[]/.test(t.abs) && inWorkflow(t.abs)
        const matches = pattern && !HAS_PARENT.test(t.from[1]) ? matchesOf(t.abs) : null
        // nor when the folder a relative path starts from cannot be told, or the command goes through too many
        const closed = (pattern && matches === null) || /[$`]/.test(t.abs) || t.cds?.lost === true || t.cds?.places.size > 50
        let opened = false
        for (const p of [t.abs, realTarget(t.abs).real, ...kernel, ...(matches ?? []).map((m) => realTarget(m).real)]) {
            const at = { platform, folder: t.folder === true }
            const free = !closed && inWorkflow(p)
            opened ||= free
            let area = free ? null : areaOf(p, areas, open, at)
            if (area?.id === "library") area = areaOf(p, areas, open, { ...at, project: project() })
            if (area) return refuseArea(`${what(t.abs, t.link)}, in ${shown(area.path)}, a protected area (${area.id})`, area.id)
            if (gitFileOf(p, { platform })) return refuseArea(`${what(t.abs, t.link)}, a hook or the config of a git repository`, "git-files")
        }
        // open from the folder the command should be in, and closed from another it is in when a `cd` fails or does not run
        if (opened)
            for (const from of t.cds?.places ?? [])
                for (const p of new Set([path.resolve(from, t.from[1]), realTarget(path.resolve(from, t.from[1])).real])) {
                    const area = inWorkflow(p) ? null : areaOf(p, areas, open, { platform, folder: t.folder === true })
                    if (area && area.id !== "library")
                        return refuseArea(`${what(p, t.link)}, in ${shown(area.path)}, a protected area (${area.id}), when a \`cd\` of it fails (name the file by its full path)`, area.id)
                }
    }
    if (!bash) return
    const flat = flattenHeredocs(cmd).flat
    for (const words of lex(flat).flatMap(bothEnvs)) {
        const prog = osSettingsOf(words)
        if (prog) return refuseArea(`This command runs \`${prog}\`, which changes the settings of the OS or of an app`, "os-settings")
    }
    if (runsDownload(flat)) return refuseArea("This command runs what curl or wget downloads", "run-download")
}

// A failure inside section 5 lets the call through, as one inside section 4 does: a guard that breaks ordinary work is
// as bad as one that misses.
try {
    protectedSection()
} catch {}

if (bash) silentCheck()

// --- 6. Merge only through land; the history of the main branch ----------------------------------------------------
// The merge condition (bin/land: CI on the head, the review and Check marks, the Code story, the main branch not red) holds only when the merge goes through land. land runs its own `gh pr merge` from node, which no
// hook sees; every other way an agent merges or writes the main branch is a shell command, and this section reads it,
// in every project with a profile (no profile — a folder in no project, or a machine with no gate registry at all — and
// it is silent, as section 3 is), in every
// permission mode, for every Session: the main one, a Subagent, Codex. Refused:
//   - `gh pr merge <N>` unless `land --check <N> -C <dir>` answers ready (exit 0) within LAND_MS: a wait (exit 1) is
//     refused with land's line, and no answer — exit 2, a timeout, no land, a signal — with "run land": for a merge the
//     guard fails closed. <dir> is the checkout of the repository the PR is in (-R <owner>/<repo>, a PR's URL) or the
//     folder the command runs in. A merge with no number (the current branch's PR, a branch name, a variable), and one
//     after a `git push` in the same command (land checked the head before that push), are refused (merge-outside-land);
//   - always: `gh pr merge --admin` and `--auto` (merge-flag); `gh api` writes of …/pulls/<N>/merge and …/merges, and
//     the GraphQL mutations mergePullRequest, enablePullRequestAutoMerge, enqueuePullRequest and mergeBranch (merge-api);
//     a push into the main branch (worktree.base, baseBranch of lib/tickets-place.cjs; else origin/HEAD; else main and master) or its
//     removal — a refspec that lands on it, `--delete`, a push with no refspec from the branch itself or, by push.default,
//     to its upstream, a pattern refspec, `gh api` writes of git/refs/heads/<main> (push-main); a force push without a
//     lease: --force, -f, a +refspec, also with a lease (push-force); --mirror, --all, --branches, --prune (push-all). A
//     push with a lease (`--force-with-lease=<branch>:<sha>`) into another branch, a PR's, goes on;
//   - a commit status review, check/* or deploy written by `gh api …/statuses/<sha>` (the context from -f/-F, a
//     file, an --input payload or its heredoc; one the guard cannot read is refused too) (status-marks): bin/ticket mark
//     of the main Session writes them (section 4 refuses it to a Subagent);
//   - with workflow.merge null (people merge) every `gh pr merge` of an agent (merge-by-people).
// With workflow.ci "batch" a PR merges without CI on its head (bin/wave-gate), which land does not judge: `gh pr merge`
// there is not asked of land, the main Session merges and a Subagent is refused; the other rules hold. A PR whose base is
// not the main branch (the night branch of a night run, read with gh pr view) is not asked of land either. A profile that cannot be read refuses a merge and a status write;
// a push is judged with the main branch git tells (origin/HEAD, else main and master). A registry that is there but cannot
// be read is such a profile; no registry at all (noGateRegistry of gate-paths.mjs) is no project, so every rule here is silent, the merge and
// status rules as the push ones: there is no project and no bin/land on that machine to send any of them to.
// shortcut: lexical, as every rule here: a script that runs gh or git itself (`node -e "…spawnSync('gh', …)"`), a
// destination behind a variable the guard cannot read, a remote's own push refspecs (remote.<name>.push), the REST
// contents API writing a file into the main branch and a token used past gh (curl) pass; the spec's risks name it. A
// named pipe (FIFO) made by an earlier command (`mkfifo /tmp/q`, then `gh api graphql -F query=@/tmp/q & echo … >
// /tmp/q`) makes the hook's own read of that file wait until the hook's time runs out, and the command then runs unchecked. Redo:
// none planned — the agent's own powers, described rather than closed (the spec, Q1 and Q5).
// Known limits, each small and described rather than closed (the guard is lexical; land checks the PR at merge):
//   - a `git push` after a merge started in the background (`gh pr merge 1 & git push …`) is not counted as a move: the
//     calls are read in order, and the merge is judged before the push is seen;
//   - `profile-set` of tickets.branch, tickets.path and tickets.trail_section stays open to an agent (section 4 guards
//     tickets.root and the whole `tickets` object only), though they decide which ticket land --check reads;
//   - a status context in the query string is read only as `?context=`: `?Context=` is not checked;
//   - a clone of the same remote that no project registers is a folder in no project: the section is silent there;
//   - MERGE_MUTATIONS names the merge mutations only: updateRef, createCommitOnBranch and deleteRef, which may write the
//     main branch through GraphQL, are not refused;
//   - a shell that reads its script from a heredoc or from stdin (`bash <<'EOF'`, `… | sh`) is not read as commands;
//   - mergeReadLeft is a budget of its own (5 s from the first read), not capped by HOOK_UNTIL; LAND_MS and the base
//     read are;
//   - `gh pr merge <N>` need not carry `--match-head-commit <sha>`: a push to the PR between land's answer and the merge
//     merges a head land did not check.
const LAND = process.env.CLAUDE_LAND_BIN || path.join(BIN, "land")
// The time land --check gets: well inside the hook's limit with the reads before it. A test may shorten it, never
// lengthen it.
const LAND_MS = (() => {
    const DEFAULT = 18000
    const v = Number(process.env.CLAUDE_GUARD_LAND_MS)
    return Number.isInteger(v) && v > 0 ? Math.min(v, DEFAULT) : DEFAULT
})()
// The reads of this section (bin/profile, git) share a budget of their own, counted from the first.
let mergeReadsUntil = 0
const mergeReadLeft = () => Math.max(1, (mergeReadsUntil ||= Date.now() + 5000) - Date.now())
const LAND_STEP = "A PR merges only through bin/land, which checks the merge condition first (CI, the review and Check marks, the Code story); the Orchestrator runs it"

// The words of a command past what runs the next word: assignments, sudo with its options and their numbers
// (`sudo -u 501`), which takes any name before the `=` of an assignment (`sudo A-B=x`), the wrappers of pastRunners (env,
// command, nohup, timeout, xargs…), `strict` as there.
function pastWrappers(words, strict = false) {
    for (let w = pastRunners(words, strict); ; w = pastRunners(w, strict)) {
        if (!w.length || baseName(w[0]).toLowerCase() !== "sudo") return w
        w = w.slice(1)
        while (w.length && (/^-/.test(w[0]) || /^[^/=-][^=]*=/.test(w[0]) || /^\d+(\.\d+)?[smhd]?$/.test(w[0]))) w = w.slice(1)
    }
}
// The same, past node before a script too.
function runOf(words, strict = false) {
    const w = pastWrappers(words, strict)
    if (w.length && /^(node|nodejs)$/.test(baseName(w[0]).toLowerCase())) {
        const k = w.findIndex((a, i) => i > 0 && !a.startsWith("-"))
        return k === -1 ? [] : w.slice(k)
    }
    return w
}

// The command substitutions inside a word, `$( … )` and backticks, as their own command text.
function substitutionsOf(word) {
    const out = []
    for (let i = 0; i < word.length; i++) {
        if (word[i] === "$" && word[i + 1] === "(") {
            let depth = 1
            let j = i + 2
            for (; j < word.length && depth; j++) depth += word[j] === "(" ? 1 : word[j] === ")" ? -1 : 0
            out.push(word.slice(i + 2, depth ? j : j - 1))
            i = j - 1
        } else if (word[i] === "`") {
            const j = word.indexOf("`", i + 1)
            out.push(word.slice(i + 1, j === -1 ? word.length : j))
            i = j === -1 ? word.length : j
        }
    }
    return out
}

// The commands of `src` with the folder each runs in, `cd` and `git -C` followed, a shell's script (scriptOf), eval and
// command substitutions read a level down (four at most): [{w, prog, dir, vars, bodies, piped, reads, named}]. vars —
// the plain values the command set before (`B=main; …`); piped — a pipe feeds the command's stdin; reads — the targets of its
// input redirections (`< payload.json`); named — the paths the commands before it name, any of which they may write.
function mergeCalls(src, dir, vars, out, bodies, depth = 0, named = new Set()) {
    const flat = flattenHeredocs(src)
    const all = depth === 0 ? flat.bodies : bodies
    const folders = foldersIn(flat.flat, startAt(dir))
    for (const words of lex(flat.flat).flatMap(bothEnvs)) {
        dir = folders.of(words).dir
        const before = new Set(named)
        for (const x of [...words, ...words.redirects]) for (const p of namedPaths(x, dir)) named.add(p)
        const piped = afterPipe(flat.flat, words)
        const reads = words.redirects.filter((r) => !words.writes.includes(r))
        if (depth < 4) for (const x of words) for (const inner of substitutionsOf(x)) mergeCalls(inner, dir, vars, out, all, depth + 1, named)
        if (words.every((x) => ASSIGNMENT.test(x)) || words[0] === "export")
            for (const x of words) {
                const m = x.match(/^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/)
                if (m) vars[m[1]] = /`|\$\(/.test(m[2]) ? undefined : m[2]
            }
        // strict: words after env that cannot be read throw, and the section refuses the command when it looks like a merge,
        // a push or a mark
        const w = runOf(words, true)
        if (!w.length) continue
        const prog = baseName(w[0]).toLowerCase()
        if (CHANGES_FOLDER.test(prog)) {
            folders.move(changeFolder(folders.of(words), prog, w.slice(1)), words)
            continue
        }
        if (depth < 4 && AREA_SHELLS.test(prog)) {
            const script = scriptOf(w)
            if (script !== null) mergeCalls(script, dir, vars, out, all, depth + 1, named)
            continue
        }
        if (depth < 4 && prog === "eval") {
            mergeCalls(w.slice(1).join(" "), dir, vars, out, all, depth + 1, named)
            continue
        }
        out.push({ w, prog, dir, vars: { ...vars }, bodies: all, piped, reads, named: before })
    }
    return out
}

// The project a merge command acts on: the checkout of the GitHub repository it names (`<owner>/<repo>`, found among the
// registered checkouts by their remotes), else the folder it runs in. null — no project; {profile: null, unread, dir}
// — a profile that cannot be read; {profile, dir}.
function mergeProject(dir, repo) {
    let at = dir
    if (repo) {
        const found = endpointCheckouts(`repos/${repo}/`, dir)
        if (found.length) at = found[0]
    }
    const read = projectProfile(at, mergeReadLeft)
    return read ? { ...read, dir: at } : null
}
// `<owner>/<repo>` of -R and of a URL (github.com/o/r, https://github.com/o/r/pull/7), or null.
function repoOf(value) {
    const m = String(value ?? "")
        .replace(/^https?:\/\/[^/]+\//, "")
        // `<host>/<owner>/<repo>`, the other form -R takes
        .replace(/^(?:github\.com\/|[\w.-]+\/(?=[\w.-]+\/[\w.-]+$))/, "")
        .match(/^([\w.-]+)\/([\w.-]+)/)
    return m ? `${m[1]}/${m[2].replace(/\.git$/, "")}` : null
}
const unreadProfile = (found, what, rule) =>
    deny(`${what}, and the profile of ${found.dir} could not be read (${found.unread}): the guard cannot tell the merge condition, so it refuses. ${LAND_STEP}.`, rule)

// The main branch of a project by every name worktree.base may stand for (baseBranch of lib/tickets-place.cjs: `origin/main`
// → main, `feature/main` whole when no remote is called feature), else the branch origin/HEAD points to; neither — main
// and master.
function mainBranches(profile, dir) {
    const { names } = baseBranch(profile, (args) => gitOut(dir, args))
    return names.length ? names : ["main", "master"]
}
// What git answers in `dir`, or in its nearest parent there is when the command makes it first; "" — no answer.
const gitOut = (dir, args) => {
    const r = spawnSync(GIT, ["-C", nearestFolder(dir), ...args], { encoding: "utf8", timeout: mergeReadLeft(), windowsHide: true })
    return r.status === 0 ? r.stdout.trim() : ""
}

// gh pr merge: the flags that take a value (any other is a switch).
const PR_MERGE_VALUES = new Set(["-R", "--repo", "-t", "--subject", "-b", "--body", "-F", "--body-file", "-A", "--author-email", "--match-head-commit"])
// What a gh call does to a PR that a later `gh pr merge` of the same command would merge past: a change of a PR's base
// (`gh pr edit --base`, a REST write of `pulls/<N>` with a base field or a body), a REST write of a branch ref (the head
// moves). null — neither.
function ghMoves(c) {
    const args = c.w.slice(1)
    const words = args.filter((a) => !a.startsWith("-"))
    if (words[0] === "pr" && words[1] === "edit" && args.some((a) => /^(--base|-B)(=|$)/.test(a) || /^-B./.test(a))) return "a change of the PR's base (gh pr edit --base)"
    const k = args.indexOf("api")
    if (k === -1) return null
    const req = ghApiRequest(args.slice(k + 1))
    if (!req) return null
    const method = req.method || (req.fields.length || req.input !== undefined ? "POST" : "GET")
    if (method === "GET" || method === "HEAD") return null
    if (/^repos\/[^/]+\/[^/]+\/pulls\/[^/]+$/.test(req.p) && (req.input !== undefined || req.fields.some(([, kv]) => /^base=/.test(kv))))
        return "a change of the PR's base (a REST write of the pull request)"
    if (/^repos\/[^/]+\/[^/]+\/git\/refs\/heads\/.+$/.test(req.p)) return "a REST write of a branch (the head moves)"
    return null
}
function ghMerge(c, moved, asks) {
    const args = c.w.slice(1)
    const pos = []
    const flags = new Set()
    let repo = null
    for (let k = 0; k < args.length; k++) {
        const a = args[k]
        if (a === "--") {
            pos.push(...args.slice(k + 1))
            break
        }
        const long = a.match(/^(--[a-z-]+)=([\s\S]*)$/)
        if (long) {
            if (long[1] === "--repo") repo = long[2]
            else if (long[2] !== "false") flags.add(long[1])
        } else if (PR_MERGE_VALUES.has(a)) {
            const v = args[++k]
            if (a === "-R" || a === "--repo") repo = v
        } else if (/^-R./.test(a)) repo = a.slice(2)
        else if (a.startsWith("-")) flags.add(a)
        else pos.push(a)
    }
    if (pos[0] === "api") return ghApiMerge(c, args.slice(args.indexOf("api") + 1))
    if (pos[0] !== "pr" || pos[1] !== "merge") return
    repo &&= repo.replace(SHELL_VARIABLE, (m, braced, bare) => (typeof c.vars[braced ?? bare] === "string" ? c.vars[braced ?? bare] : m))
    const target = pos[2]
    const url = typeof target === "string" ? target.match(/\/pull\/(\d+)(\/|$)/) : null
    const found = mergeProject(c.dir, repoOf(repo) || (url ? repoOf(target) : null))
    if (!found) return
    const said = `\`gh pr merge${target ? ` ${target}` : ""}\``
    // gh prints its help and merges nothing
    if (flags.has("--help") || flags.has("-h")) return
    const bypass = ["--admin", "--auto"].filter((f) => flags.has(f))
    if (!found.profile) return unreadProfile(found, `This command runs ${said}`, bypass.length ? "merge-flag" : "merge-outside-land")
    if (bypass.length)
        deny(
            `${said} with ${bypass.join(" and ")} merges past the merge condition (${bypass.includes("--admin") ? "--admin skips the branch protection" : "--auto merges later, when GitHub's own checks pass, without land"}): the guard refuses it in any permission mode. ` +
                `${LAND_STEP}; name the PR and why it should merge in your report.`,
            "merge-flag"
        )
    if (flags.has("--disable-auto")) return
    if (found.profile.workflow && Object.hasOwn(found.profile.workflow, "merge") && found.profile.workflow.merge === null)
        deny(`${said}: in this project people merge (workflow.merge null), so no agent merges a PR. Say in your report that the PR is ready, and leave the merge to them.`, "merge-by-people")
    const ci = found.profile.workflow?.ci || "pr"
    // CI after the merge (batch): land does not judge such a merge; the main Session merges, a Subagent never does
    if (ci !== "pr") {
        if (subagent)
            deny(
                `${said}: with workflow.ci ${JSON.stringify(ci)} a PR merges without CI on its head, which land does not judge, so only the main Session merges here, not a Subagent. ` +
                    "Say in your report that the PR is ready, and leave the merge to the Orchestrator.",
                "merge-outside-land"
            )
        return
    }
    const n = url ? url[1] : typeof target === "string" && /^#?[1-9]\d*$/.test(target) ? target.replace(/^#/, "") : null
    if (!n)
        deny(
            `${said} names no PR by its number${target ? ` (${target})` : " (it would merge the PR of the current branch)"}, so the guard cannot ask land whether it is ready. ` +
                `Name the PR by its number: gh pr merge <N>, and it merges when \`land --check <N>\` says ready. ${LAND_STEP}.`,
            "merge-outside-land"
        )
    // land and the base read see the PR as it is before the command runs, not as another part of it leaves it (a push,
    // a change of a base, a branch write — before the merge or after it, of this PR or another)
    if (moved)
        deny(
            `${said} and ${moved} are in the same command: land and the guard read the PR as it is before the command runs, not as it merges. ` +
                "Do them in separate commands: push or retarget, wait for CI on the PR as it is then, and leave the merge to land.",
            "merge-outside-land"
        )
    // land judges the PR of that number in a registered checkout: for a repository none has, it would judge the PR of the
    // same number of this project
    const other = repo ? repoOf(repo) || repo : url ? repoOf(target) : null
    if (other && !endpointCheckouts(`repos/${other}/`, c.dir).length)
        deny(
            `${said} merges in ${other}, which is no remote of a registered checkout: the guard cannot ask land about a PR there, and for a merge it fails closed. ` +
                `Name the PR and the repository in your report. ${LAND_STEP}.`,
            "merge-outside-land"
        )
    // a PR into another branch (the night branch of a night run) is not land's: only the rules above hold for it
    const base = prBase(url ? target : n, found.dir, repo)
    if (base !== null && !mainBranches(found.profile, found.dir).includes(base)) return
    asks.push({ n, dir: found.dir, said })
}

// The base branch of a PR as GitHub tells it (`gh pr view <N|URL> --json baseRefName`), or null when gh gives no answer
// in time: the PR is then taken as one into the main branch, and land is asked. CLAUDE_GUARD_GH — a program used instead
// of gh (tests; a .mjs file runs with this node).
const GH_BASE_MS = 4000
function prBase(target, dir, repo) {
    const left = Math.min(GH_BASE_MS, HOOK_UNTIL - Date.now())
    if (left <= 0) return null
    const bin = process.env.CLAUDE_GUARD_GH || "gh"
    const [file, pre] = bin.endsWith(".mjs") ? [process.execPath, [bin]] : [bin, []]
    const r = spawnSync(file, [...pre, "pr", "view", target, "--json", "baseRefName", "--jq", ".baseRefName", ...(repo ? ["-R", repo] : [])], {
        cwd: dir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: left,
        windowsHide: true,
    })
    const base = r.status === 0 && !r.error ? (r.stdout || "").trim() : ""
    return /^\S+$/.test(base) ? base : null
}

// land --check <N> -C <dir> for each `gh pr merge <N>` the section let through; anything but ready is refused.
function askLand(asks) {
    for (const a of asks) {
        const left = Math.min(LAND_MS, HOOK_UNTIL - Date.now())
        const runLand = `run land on a state file with this PR (or \`land --check ${a.n}\` to see why), or ask the Orchestrator to. ${LAND_STEP}.`
        if (!fs.existsSync(LAND)) deny(`${a.said} was not run: bin/land, which tells whether the PR is ready, does not exist (${LAND}), and for a merge the guard fails closed: ${runLand}`, "merge-outside-land")
        if (left <= 0) deny(`${a.said} was not run: no time was left in the hook to ask \`land --check ${a.n}\`, and for a merge the guard fails closed: ${runLand}`, "merge-outside-land")
        const r = spawnSync(process.execPath, [LAND, "--check", a.n, "-C", a.dir], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: Math.max(1, left), windowsHide: true })
        const line = firstLine(r.stdout) || firstLine(r.stderr)
        if (r.status === 0) continue
        if (r.status === 1 && !r.error) deny(`${a.said} was not run: the PR is not ready — land --check says \`${line}\`. ${LAND_STEP}: it merges the PR once it is ready.`, "merge-outside-land")
        const why =
            r.error?.code === "ETIMEDOUT"
                ? `\`land --check ${a.n}\` did not answer in ${Math.round(left / 100) / 10} s`
                : r.error
                  ? `\`land --check ${a.n}\` could not start (${r.error.code || r.error.message})`
                  : `\`land --check ${a.n}\` cannot tell (${r.signal ? `signal ${r.signal}` : `exit ${r.status}`}${line ? `: ${line}` : ""})`
        // a profile with no workflow.ci_check: no land merges in this project until the owner names the check
        const fix = /names no workflow\.ci_check/.test(line)
            ? " The project's profile names no workflow.ci_check, so no merge is ready until it does. If this Session has the worfy-canvas tool profile_propose, " +
              "propose workflow.ci_check there (the owner accepts it in a card); otherwise the owner sets it in the Edit profile form of worfy, " +
              "or with `profile-set --field workflow.ci_check` outside an agent Session (the guard refuses it to agents)."
            : ""
        deny(`${a.said} was not run: ${why}, and for a merge the guard fails closed: ${runLand}${fix}`, "merge-outside-land")
    }
}

// The GraphQL mutations that merge a PR or a branch, or switch auto-merge on.
const MERGE_MUTATIONS = /\b(mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch)\b/
// The commit statuses the merge condition reads: the marks of bin/ticket mark and the deploy.
const MARK_CONTEXT = /^(review|deploy|check\/.+)$/i
const UNREAD_GRAPHQL = "a GraphQL request whose text the guard cannot read"
function ghApiMerge(c, args) {
    const req = ghApiRequest(args)
    if (!req) return
    const { p, input, fields, graphql } = req
    const method = req.method || (fields.length || input !== undefined ? "POST" : "GET")
    const writes = method !== "GET" && method !== "HEAD"
    const said = `\`gh api ${req.endpoint}\``
    // The texts of the request: field values, a @file or --input file, stdin (@-, --input -). null — a text the guard
    // cannot read, which it refuses: stdin from a pipe, or with neither an input redirection nor a heredoc; a file that
    // is not there, or that a command before this one names (it may write it first); a command substitution.
    // The hook's own stdin is the call it judges, read already: /dev/stdin and /dev/fd/* of the hook say nothing of the
    // command's; an empty text, a process substitution (`<(…)`, no file name left) are unread too.
    const file = (f) => {
        if (f === "" || /^<\(|^\/dev\/(stdin|fd\/)|^\/proc\/self\/fd\//.test(f)) return [null]
        const abs = path.resolve(c.dir, expandPath(f))
        if (c.named.has(abs)) return [null]
        const t = fileText(f, c.dir)
        return t.length && t[0].trim() !== "" ? t : [null]
    }
    const stdin = () => (c.piped ? [null] : c.reads.length ? c.reads.flatMap(file) : c.bodies.length ? c.bodies.map((b) => (b.trim() === "" ? null : b)) : [null])
    // a shell variable the command set before is read as its value; any other stays as written, for the check to judge
    const resolve = (v) => (/`|\$\(/.test(v) ? null : v.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (m, n) => (typeof c.vars[n] === "string" ? c.vars[n] : m)))
    const texts = (key) => {
        const out = []
        for (const [flag, kv] of fields) {
            const eq = kv.indexOf("=")
            if (eq === -1 || (key && kv.slice(0, eq) !== key)) continue
            const value = kv.slice(eq + 1)
            if (flag === "--field" && value === "@-") out.push(...stdin())
            else if (flag === "--field" && value.startsWith("@")) out.push(...file(value.slice(1)))
            else out.push(resolve(value))
        }
        return out
    }
    const inputText = () => (input === undefined ? [] : input === "-" ? stdin() : file(input))
    // a GraphQL text with a shell variable left in it: a `$name` the query does not declare (`query($name: Int!)`)
    const unresolved = (t) => /\$\{/.test(t) || [...t.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)].some(([, n]) => !new RegExp(`\\$${n}\\s*:`).test(t))
    const project = () => mergeProject(c.dir, graphql ? null : repoOf(p.replace(/^repos\//, "")))
    let rule = null
    let what = null
    if (graphql) {
        const all = [...texts(null), ...inputText()]
        const hit = all.find((t) => typeof t === "string" && MERGE_MUTATIONS.test(t))
        if (hit) [rule, what] = ["merge-api", `the GraphQL mutation ${hit.match(MERGE_MUTATIONS)[1]}`]
        else if (req.search !== "" || [...texts("query"), ...inputText()].some((t) => t === null || unresolved(t))) [rule, what] = ["merge-api", UNREAD_GRAPHQL]
    } else if (writes && /^repos\/[^/]+\/[^/]+\/pulls\/[^/]+\/merge$/.test(p)) [rule, what] = ["merge-api", "a merge of the PR through the REST API"]
    else if (writes && /^repos\/[^/]+\/[^/]+\/merges$/.test(p)) [rule, what] = ["merge-api", "a merge of one branch into another through the REST API"]
    else if (writes && /^repos\/[^/]+\/[^/]+\/git\/refs\/heads\/.+$/.test(p)) [rule, what] = ["push-main", null]
    else if (writes && /^repos\/[^/]+\/[^/]+\/statuses\/[^/]+$/.test(p)) {
        // every context the request may carry: the fields, the endpoint's query string and, with --input, the body (gh
        // then sends the fields in the query string); none at all — GitHub's "default", which no rule reads
        const ctx = [
            ...texts("context"),
            ...new URLSearchParams(req.search).getAll("context"),
            ...(input === undefined
                ? []
                : inputText().map((t) => {
                      if (t === null) return null
                      try {
                          const v = JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t)?.context
                          return v === undefined ? undefined : typeof v === "string" ? v : null
                      } catch {
                          return null
                      }
                  })),
        ]
        const bad = ctx.find((x) => x === null || (typeof x === "string" && (/[$`]/.test(x) || MARK_CONTEXT.test(x.trim()))))
        if (bad !== undefined)
            [rule, what] = ["status-marks", bad === null || /[$`]/.test(bad) ? "a commit status whose context the guard cannot read" : `the commit status ${bad.trim()}`]
    }
    if (!rule) return
    const found = project()
    if (!found) return
    if (!found.profile) return unreadProfile(found, `${said} writes ${what || "a branch of the repository"}`, rule)
    if (rule === "push-main") {
        const branch = p.replace(/^repos\/[^/]+\/[^/]+\/git\/refs\/heads\//, "")
        const main = mainBranches(found.profile, found.dir)
        if (!main.includes(branch)) return
        deny(`${said} (${method}) moves or removes ${branch}, the main branch of this project: its history changes only by a merge through bin/land. ${LAND_STEP}.`, rule)
    }
    if (rule === "status-marks")
        deny(
            `${said} writes ${what}: the merge condition reads the commit statuses review, check/* and deploy, so no agent writes them past their tools — ` +
                "bin/ticket mark of the main Session writes review and check/*, and the deploy writes deploy. " +
                "Put the verdict into your report.",
            rule
        )
    if (what === UNREAD_GRAPHQL)
        deny(
            `${said} sends ${what} (stdin from a pipe, a shell variable, a command substitution, or a file that is not there or that the command writes first): ` +
                "it may merge past the merge condition, so the guard refuses it in any permission mode. Give the query as a literal -f query='…' or a file that exists before the command.",
            rule
        )
    deny(`${said} is ${what}, which merges past the merge condition: the guard refuses it in any permission mode. ${LAND_STEP}; name the PR in your report.`, rule)
}

// git push: what it pushes, and where. null — not a push.
const PUSH_VALUES = new Set(["--receive-pack", "--exec", "-o", "--push-option"])
// The long options of git push: git takes any unique start of one (`--mirr` is --mirror, `--del` is --delete).
const PUSH_LONG = [
    "--all", "--branches", "--mirror", "--prune", "--delete", "--tags", "--follow-tags", "--dry-run", "--porcelain", "--force", "--force-with-lease",
    "--force-if-includes", "--repo", "--set-upstream", "--signed", "--atomic", "--push-option", "--receive-pack", "--exec", "--thin", "--quiet",
    "--verbose", "--progress", "--recurse-submodules", "--verify", "--ipv4", "--ipv6", "--no-force", "--no-force-with-lease", "--no-force-if-includes",
    "--no-verify", "--no-thin", "--no-signed", "--no-atomic", "--no-follow-tags", "--no-recurse-submodules", "--no-progress",
]
function pushOption(name) {
    if (!name.startsWith("--") || PUSH_LONG.includes(name)) return name
    const hits = PUSH_LONG.filter((o) => o.startsWith(name))
    return hits.length === 1 ? hits[0] : name
}
function gitPush(c) {
    const w = c.w
    let dir = c.dir
    const config = {}
    let i = 1
    for (; i < w.length; i++) {
        const a = w[i]
        if (a === "-C" && w[i + 1] !== undefined) dir = path.resolve(dir, expandPath(w[++i]))
        else if (a === "-c" && w[i + 1] !== undefined) {
            const kv = w[++i]
            const eq = kv.indexOf("=")
            config[(eq === -1 ? kv : kv.slice(0, eq)).toLowerCase()] = eq === -1 ? "true" : kv.slice(eq + 1)
        } else if (a === "--git-dir" || a === "--work-tree" || a === "--namespace") i++
        else if (!a.startsWith("-")) break
    }
    if (w[i] !== "push") return null
    const push = { dir, config, force: false, lease: false, del: false, tags: false, many: [], remote: null, refspecs: [] }
    const pos = []
    const args = w.slice(i + 1)
    for (let k = 0; k < args.length; k++) {
        const a = args[k]
        if (a === "--") {
            pos.push(...args.slice(k + 1))
            break
        }
        const name = pushOption(a.replace(/=[\s\S]*$/, ""))
        if (name === "--force") push.force = true
        else if (name === "--no-force") push.force = false
        else if (name === "--force-with-lease") push.lease = true
        else if (name === "--no-force-with-lease") push.lease = false
        else if (["--mirror", "--all", "--branches", "--prune"].includes(name)) push.many.push(name)
        else if (name === "--delete") push.del = true
        else if (name === "--tags") push.tags = true
        else if (name === "--repo") push.remote = a.includes("=") ? a.slice(a.indexOf("=") + 1) : args[++k]
        else if (PUSH_VALUES.has(name)) k += a.includes("=") ? 0 : 1
        else if (/^-[A-Za-z0-9]+$/.test(a)) {
            for (let p = 1; p < a.length; p++) {
                if (a[p] === "f") push.force = true
                else if (a[p] === "d") push.del = true
                else if (a[p] === "o") {
                    if (p === a.length - 1) k++
                    break
                }
            }
        } else if (!a.startsWith("-")) pos.push(a)
    }
    if (push.remote === null) push.remote = pos.shift() ?? null
    push.refspecs = pos
    return push
}

// The branches a push lands on or removes, as written with what the command set expanded; a branch of the current one
// ($(git branch --show-current), HEAD, no refspec) is read from git. A name behind a variable it cannot read is left out.
const SHELL_VARIABLE = /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g
function pushTargets(push, vars) {
    let current
    const currentBranch = () => (current ??= gitOut(push.dir, ["symbolic-ref", "--short", "-q", "HEAD"]))
    const expand = (s) =>
        s
            .replace(/\$\(\s*git\s+(branch\s+--show-current|rev-parse\s+--abbrev-ref\s+HEAD|symbolic-ref\s+(-q\s+)?--short\s+(-q\s+)?HEAD)\s*\)/g, () => currentBranch())
            .replace(SHELL_VARIABLE, (m, braced, bare) => (typeof vars[braced ?? bare] === "string" ? vars[braced ?? bare] : m))
    const out = []
    const add = (ref) => {
        const r = expand(ref)
            .replace(/^refs\/heads\//, "")
            .replace(/^heads\//, "")
        if (r === "HEAD" || r === "@") out.push(currentBranch())
        else if (r && !/[$`]/.test(r)) out.push(r)
    }
    if (!push.refspecs.length && !push.many.length) {
        // --delete with nothing to delete, --tags alone (the tags and no branch)
        if (push.del || push.tags) return out
        // what a push with no refspec pushes: push.default (git's default is simple: the branch to the one of its name)
        const mode = (push.config["push.default"] ?? gitOut(push.dir, ["config", "--get", "push.default"])) || "simple"
        if (mode === "matching") out.push("*")
        else if (mode === "upstream" || mode === "tracking") {
            const up = gitOut(push.dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])
            if (up) out.push(up.slice(up.indexOf("/") + 1))
        } else if (mode !== "nothing") out.push(currentBranch())
        return out
    }
    for (const spec of push.refspecs) {
        const s = spec.replace(/^\+/, "")
        if (push.del) add(s)
        else if (s.includes(":")) add(s.slice(s.indexOf(":") + 1))
        else add(s)
    }
    return out
}

function judgePush(push, c) {
    const found = mergeProject(push.dir, null)
    if (!found) return
    const said = `\`${c.w.join(" ")}\``.replace(/\s+/g, " ")
    // a profile that cannot be read: the rules hold with the main branch git tells (origin/HEAD, else main and master);
    // an ordinary push of a branch still goes on
    if (push.many.length)
        deny(
            `${said}: ${push.many.join(" and ")} pushes or removes many branches at once, the main branch among them. ` +
                "Push the one branch of the PR: git push origin HEAD:<branch>.",
            "push-all"
        )
    if (push.force || push.refspecs.some((s) => s.startsWith("+")))
        deny(
            `${said} rewrites a branch without a lease (--force, -f or a +refspec; with --force a lease does not hold), so it may drop commits pushed from elsewhere. ` +
                "After a rebase push with a lease on the head the PR had: git push --force-with-lease=<branch>:<headRefOid> origin HEAD:<branch>.",
            "push-force"
        )
    const main = mainBranches(found.profile || null, push.dir)
    const glob = (t) => new RegExp(`^${t.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`)
    const hit = pushTargets(push, c.vars).find((t) => main.some((m) => (t.includes("*") ? glob(t).test(m) : t === m)))
    if (hit === undefined) return
    deny(
        `${said} ${push.del || push.refspecs.some((s) => s.replace(/^\+/, "").startsWith(":")) ? "removes" : "pushes into"} ${main.join(" or ")}, the main branch of this project: its history changes only by a merge through bin/land. ` +
            `Push to the branch of the PR (git push origin HEAD:<branch>). ${LAND_STEP}.`,
        "push-main"
    )
}

function mergeSection() {
    if (!bash) return
    if (process.env.CLAUDE_GUARD_MERGE_THROW === "1") throw new Error("CLAUDE_GUARD_MERGE_THROW is set (a test of the failure path)")
    const asks = []
    // what another part of the command does to a PR: a git push before the merge; a change of a base or a REST write of a
    // branch anywhere in it, since `(sleep 1; gh pr merge 5) & gh pr edit 5 --base main` runs the change first
    const calls = mergeCalls(cmd, cwdOf(), {}, [], [])
    let moved = calls.map((c) => (c.prog === "gh" ? ghMoves(c) : null)).find(Boolean) ?? null
    for (const c of calls) {
        if (c.prog === "git") {
            const push = gitPush(c)
            if (push) {
                moved ??= "a git push"
                judgePush(push, c)
            }
        } else if (c.prog === "gh") {
            ghMerge(c, moved, asks)
        }
    }
    askLand(asks)
}

// A failure inside this section refuses a command that looks like a merge, a push or a mark (for a merge the guard
// fails closed); any other command goes on, as after a failure of sections 4 and 5. process.exit inside deny() ends the
// hook before this catch.
try {
    mergeSection()
} catch (e) {
    if (/\bgh\b[\s\S]*\b(merge|statuses|graphql)\b|\bgit\b[\s\S]*\bpush\b|\bticket\b[\s\S]*\bmark\b/.test(cmd))
        deny(`The guard failed while it read this command (${e?.message || e}), and it may merge, push or write a mark: for those it fails closed. ${LAND_STEP}.`, "merge-outside-land")
}

if (asked) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: asked } }))
    process.exit(0)
}
ok()

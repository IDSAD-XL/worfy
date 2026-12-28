#!/usr/bin/env node
// Installs the stable copy of worfy outside the repository: Autopilot over worfy itself runs on
// this copy, never on a build that agents are rewriting in their worktrees (README.md, "Stable copy").
//
//   node scripts/install-stable.mjs [<target>]     (pnpm install:stable [<target>])
//
// Builds the app (`pnpm package`), copies it next to the target and swaps it in: the copy that was
// there is moved aside, the new one takes its place, and only then the old one is removed. When
// the swap fails, the old copy is put back. What an interrupted run left next to the target —
// <target>.installing-<pid>, <target>.replaced-<pid> — is cleared by the next run that has a build
// to install. Writes the commit and the build time next to the copy,
// in <target>.json: nothing is written inside the copy afterwards, since that would break the
// ad-hoc signature of a .app. Refuses with a non-zero exit code while the copy is running; it looks
// for the last time right before the swap, since the copy may be opened while the new one is copied.
// Last, the installed commit gets the GitHub commit status `deploy: success` (markDeploy): Full mode, a copy
// built here from a clean tree, origin on GitHub; otherwise — gh missing too — one line "deploy mark skipped"
// (a prebuilt app, the tests' path: no line).
//
//   macOS    the target is a path ending in .app, by default ~/Applications/worfy-stable.app;
//            the build is dist/mac*/worfy.app, copied with ditto.
//   Windows  the target is a folder, by default %LOCALAPPDATA%\worfy-stable; the build is
//            dist\win-unpacked (worfy.exe and what lies next to it). The target cannot be the
//            folder the installer of worfy uses, %LOCALAPPDATA%\Programs\worfy, nor any path that
//            starts with it (…\Programs\worfy-stable): the installer stops every program whose
//            path starts with its folder.
//
// WORFY_STABLE_PREBUILT=<path to a built app> skips the build and copies that app instead; the e2e
// tests use it to install the app they have already packaged into a temporary folder.
//
// On macOS the new copy is then registered with Launch Services (`lsregister -f`), so Notification
// Center and the Dock take its icon, not one they keep for the bundle id from an earlier worfy.
// WORFY_STABLE_LSREGISTER=<program> runs another program in its place: the unit tests use it, since
// their stand-in build is no app.
//
// The helper of an Update (worfy-update ticket 02, ADR-0089 item 4) runs it with flags:
//
//   --wait-pid <pid>   first waits for that process to quit, 120 s at most; still running then, and a
//                      copy at the target runs — a refusal, nothing changed (no copy runs: the number
//                      may be another program's by now, and the run goes on). A command worfy ran from the copy
//                      and left behind is ended after 20 s more (worfy-polish ticket 575, leftBehind).
//   --keep-previous    keeps the copy it replaces next to the target as <name>.previous
//                      (worfy-stable.previous) and its file as <name>.previous.json, instead of removing
//                      them; the one kept before is removed first. Sets no deploy mark.
//   --rollback         puts <name>.previous and its file back at the target and removes the copy it
//                      rolled back from; no build. With no previous copy, or one without the file every
//                      build has (Contents/Info.plist, worfy.exe) — a refusal, nothing changed.
//   --relaunch         afterwards, also after any refusal, starts what is at the target, detached: macOS
//                      `open <target>`, Windows <target>\worfy.exe. WORFY_STABLE_LAUNCH=<program> runs
//                      `<program> <target>` in its place, for the tests.
//   --result <file>    last, also after a refusal, writes { ok, action, commit, previous, reason?, notes }.
//
// Without flags it does what it did before: a manual `pnpm install:stable` removes the earlier copy.
//
// One file with no import of its own: a test copies it alone into another repository. The parts
// that decide by the system take it as a parameter (test/unit/install-stable-functions.test.ts).

import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, posix, win32 } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

/** The name of the app: of its program, and of the folder the installer puts it in (`name` of package.json). */
const APP = 'worfy'
/** How long the list of processes may take on Windows. */
const LISTING_TIMEOUT_MS = 30_000
/** How long the registration with Launch Services may take on macOS. */
const REGISTER_TIMEOUT_MS = 30_000
/** The largest number a process can have: Linux gives out pids up to 2^22, Windows and macOS stay far below. */
const MAX_PID = 4_194_304
/** How often and how long a step of the file system is tried again on Windows when a file is busy. */
const RETRIES = 5
const RETRY_MS = 100
/** How many times a removal that busy entries stopped is run on Windows, each with its own five waits (removeInRounds). */
export const REMOVE_ROUNDS = 5

const rulesOf = (platform) => (platform === 'win32' ? win32 : posix)

function fail(message) {
  throw new Error(message)
}

/**
 * Where the installer of worfy puts it on Windows on a first install: per user, without admin
 * rights. (A later install goes where the earlier one went, and `/D=` names another folder: such
 * a folder is known by the uninstaller in it, see notACopy.)
 */
export function installerDir(env, home) {
  return win32.join(env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local'), 'Programs', APP)
}

/** The target when none is given. */
export function defaultTarget(platform, env, home) {
  if (platform === 'win32') return win32.join(env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local'), `${APP}-stable`)
  return posix.join(home, 'Applications', `${APP}-stable.app`)
}

/**
 * The target as the script uses it, or an Error with the reason it is refused. On macOS it must
 * end in .app (a trailing slash, as shell completion writes it, is dropped first). On Windows it is
 * a folder, and:
 *   - neither the folder of the installer nor one inside or around it: the installer would
 *     overwrite the copy, or the copy the installed worfy;
 *   - no path that starts with the path of the installer's folder (…\Programs\worfy-2). The
 *     installer finds a running worfy by the text its path starts with, with no backslash at the
 *     end, and stops it: an install, an update or an uninstall of worfy would stop the copy.
 * `installed` is the folder of the installer; installerDir by default. A drive path written with
 * the prefix \\?\ or \\.\ is the same folder, and is taken without the prefix.
 */
export function checkTarget(platform, target, env, home, installed = installerDir(env, home)) {
  const rules = rulesOf(platform)
  if (platform !== 'win32') {
    const trimmed = target.length > 1 ? target.replace(/\/+$/, '') : target
    if (!trimmed.endsWith('.app')) fail(`the target must be a path ending in .app, got: ${trimmed}`)
    return trimmed
  }
  const folder = rules.resolve(target).replace(/^\\\\[?.]\\(?=[A-Za-z]:\\)/, '')
  if (rules.parse(folder).root === folder) fail(`the target must be a folder of its own, not a whole disk: ${folder}`)
  const inside = (base, path) => {
    const rel = rules.relative(base, path)
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${rules.sep}`) && !rules.isAbsolute(rel))
  }
  if (inside(installed, folder) || inside(folder, installed)) {
    fail(`the target cannot be the folder the installer of ${APP} uses (${installed}), nor one inside or around it: ${folder}`)
  }
  if (folder.toLowerCase().startsWith(installed.toLowerCase())) {
    fail(`the target cannot start with the path of the folder the installer of ${APP} uses (${installed}): the installer stops every program whose path starts with it. Got: ${folder}`)
  }
  return folder
}

/** The file next to the copy that says what it was built from. */
export function metadataPath(platform, target) {
  return platform === 'win32' ? `${target}.json` : `${target.replace(/\.app$/, '')}.json`
}

/** A pid as a number, or null when the list does not give one. */
const pidOf = (value) => (typeof value === 'number' && Number.isInteger(value) ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : null)

/**
 * A command of `ps` whose program runs a script: node, python, perl, ruby or a shell, a login shell (`-zsh`) too. The
 * folder of the program may have a space in its name; ` -` and ` /` end it, for there its arguments begin.
 */
const RUNS_A_SCRIPT = /^-?(?:\/(?:(?! [-/]).)*\/|\S*\/)?(?:node[\d.]*|bun|deno|[Pp]ython[\d.]*|perl[\d.]*|ruby[\d.]*|env|(?:ba|z|da|k|c|tc|fi)?sh)(?= )/

/** The start of a process as `ps -o lstart=` prints it with LC_TIME=C: `Mon Dec 28 10:20:00 2026`. */
const LSTART = '[A-Z][a-z]{2} [A-Z][a-z]{2} [ \\d]\\d \\d\\d:\\d\\d:\\d\\d \\d{4}'
const PS_LINE = new RegExp(`^\\s*(\\d+)\\s+(?:(\\d+)\\s+)?(?:(${LSTART})\\s+)?(\\S.*)$`)
/** That start in UTC (TZ=UTC), so that two compare as text; null when there is none, or it is no date. */
const startOf = (text) => {
  const at = new Date(`${text} UTC`)
  return text === undefined || Number.isNaN(at.getTime()) ? null : at.toISOString()
}

/**
 * The list `ps` printed, once it is known to be readable: the line of `pid`, a process that surely runs (this one), has
 * its parent and its start. In another form, with the dates of another language for example, no line would show a program
 * of the copy, and the copy would be replaced while it runs: that is a refusal (worfy-polish ticket 575).
 */
export function readableListing(listing, pid = process.pid) {
  const own = listing.split('\n').map((line) => PS_LINE.exec(line)).find((match) => match !== null && Number(match[1]) === pid)
  if (own?.[2] === undefined || startOf(own[3]) === null) {
    fail(`the list of processes ps printed could not be read (${own === undefined ? 'this process is not in it' : 'it does not say when this process started'}): whether the copy is running is not known, so it stays as it is. Try again`)
  }
  return listing
}

/**
 * Every process of a list, as copyProcesses describes the list. `inside`: a process of the copy; `program`: its program
 * itself lies in the copy, not only a script it runs; `main`: the main program of the copy; `started`: when it started,
 * in UTC, so that two compare as text; null when the list does not say.
 */
function processRows(platform, targets, listing, spell) {
  const processes = []
  if (platform !== 'win32') {
    const needles = targets.map((target) => `${target}/Contents/`)
    const mains = targets.map((target) => `${target}/Contents/MacOS/${APP}`)
    for (const line of listing.split('\n')) {
      if (line.trim() === '') continue
      const match = PS_LINE.exec(line)
      const command = match === null ? line : match[4]
      const program = needles.some((needle) => command.startsWith(needle))
      processes.push({
        pid: match === null ? null : Number(match[1]),
        ppid: match?.[2] === undefined ? null : Number(match[2]),
        started: startOf(match?.[3]),
        line: match === null ? line : `${match[1]} ${command}`,
        inside: program || (RUNS_A_SCRIPT.test(command) && needles.some((needle) => command.includes(needle))),
        program,
        main: mains.some((main) => command === main || command.startsWith(`${main} `)),
      })
    }
    return processes
  }
  const text = listing.trim()
  const parsed = text === '' ? [] : JSON.parse(text)
  const prefixes = targets.map((target) => `${target.toLowerCase()}\\`)
  const inCopy = (path) => prefixes.some((prefix) => path.toLowerCase().startsWith(prefix))
  const mains = targets.map((target) => `${target.toLowerCase()}\\${APP}.exe`)
  const main = (path) => mains.includes(path.toLowerCase())
  for (const each of Array.isArray(parsed) ? parsed : [parsed]) {
    const path = each?.ExecutablePath
    const known = { pid: pidOf(each?.ProcessId), ppid: pidOf(each?.ParentProcessId), started: typeof each?.CreationDate === 'string' ? each.CreationDate : null }
    if (typeof path === 'string') {
      const inside = inCopy(path) || inCopy(spell(path))
      processes.push({ ...known, line: `${each.ProcessId} ${path}`, inside, program: inside, main: main(path) || main(spell(path)) })
    } else if (typeof each?.Name === 'string' && each.Name.toLowerCase() === `${APP}.exe`) {
      processes.push({ ...known, line: `${each.ProcessId} ${each.Name} (Windows does not say where it runs from: another user's, or an elevated one)`, inside: true, program: true, main: true })
    } else {
      processes.push({ ...known, line: '', inside: false, program: false, main: false })
    }
  }
  return processes
}

const rowsByPid = (rows) => new Map(rows.filter((each) => each.pid !== null).map((each) => [each.pid, each]))
/** The process with the pid of the parent of `each`; undefined when there is none, or it is launchd. */
const parentIn = (byPid, each) => (each.ppid === null || each.ppid <= 1 ? undefined : byPid.get(each.ppid))
/** `child` did not start before `parent`: else the pid of its parent was given out again since. */
const startedAfter = (child, parent) => child.started !== null && parent.started !== null && parent.started <= child.started

/**
 * The processes of the copy that run, each as { pid, line, outside }: `line` is `<pid> <command>` (the
 * line runningCopies answers), `outside` says the process was started outside worfy (worfy-polish
 * ticket 58), see below.
 *
 * macOS: `listing` is the output of `ps -axo pid=,ppid=,lstart=,command=` (a list without the ppid column,
 * `pid command`, reads too: the parent of each is then unknown; and one without the start). A process counts
 * when its program lies inside one of `targets` (the path as written and its real path: a process started through a
 * symlinked folder shows the path it was started by), or when it is node, python or a shell that runs
 * something inside one, such as a hook of the Harness. A path of the copy among the arguments of another
 * program (`tail -f <copy>/Contents/…`) is no process of the copy (worfy-polish ticket 531).
 * Windows: `listing` is the JSON PowerShell prints for `Get-CimInstance Win32_Process` with
 * ProcessId, ParentProcessId, CreationDate, Name and ExecutablePath. A process counts when its executable lies
 * inside one of `targets`, in any case of the letters, as Windows shows it or as `spell` gives it:
 * Windows shows the path a program was started by, so one started through a `subst` drive or an 8.3
 * short name shows that spelling, and `spell` (onDisk) brings it to the spelling of the disk. So does
 * a worfy.exe whose path Windows does not give (the program of another user, or an elevated one): it
 * may be the copy.
 *
 * Started outside worfy is a process of the copy whose chain of parents does not lead to worfy: the
 * bundled `codex` a user started in a terminal (its parent is a shell). A process is worfy's own when
 * it, or one of its ancestors, is worfy (`worfy`, the pid of --wait-pid), is in `own` (the pids taken
 * for worfy's own while worfy still ran), or is the main program of the copy. When worfy has quit,
 * its children lose their parent: macOS gives them to launchd (ppid 1), Windows keeps the pid of the
 * parent that is gone. So the topmost process of the copy in the chain decides: a parent that is not
 * there, pid 0 or 1, or an unknown one makes it worfy's own (it is waited for, as before); a parent
 * that runs and is none of the above makes it one started outside worfy.
 */
export function copyProcesses(platform, targets, listing, { spell = (path) => path, own = new Set(), worfy } = {}) {
  const processes = processRows(platform, targets, listing, spell)
  const byPid = rowsByPid(processes)
  const parentOf = (each) => parentIn(byPid, each)
  const worfys = (pid) => pid !== null && (pid === worfy || own.has(pid))
  const outside = (start) => {
    let top = start
    // A bounded walk: Windows gives pids out again, so a chain of parents may loop.
    for (let at = start, steps = 0; at !== undefined && steps <= processes.length; at = parentOf(at), steps++) {
      if (worfys(at.pid)) return false
      if (at.inside) {
        if (at.main) return false
        top = at
      }
    }
    return parentOf(top) !== undefined
  }
  return processes.filter((each) => each.inside).map((each) => ({ pid: each.pid, line: each.line, outside: outside(each) }))
}

/**
 * The commands worfy itself ran from the copy, in a list read while worfy (`worfy`, its pid) runs: a Map of the pid of
 * each to its start (worfy-polish ticket 575). A program of the copy that worfy started, or that another such command did
 * (Claude Code and its ripgrep). Not one with another program between it and worfy, such as the shell of a Terminal card
 * or of an agent: a person or an agent started it. Nor the main program, nor a script of the copy another node runs.
 */
export function commandsOf(platform, targets, listing, worfy, spell = (path) => path) {
  const rows = processRows(platform, targets, listing, spell)
  const byPid = rowsByPid(rows)
  const commands = new Map()
  if (byPid.get(worfy)?.inside !== true) return commands
  for (const each of rows) {
    let at = each
    // A bounded walk, as in copyProcesses.
    for (let steps = 0; at !== undefined && at.pid !== worfy && at.program && steps <= rows.length; steps++) {
      const parent = parentIn(byPid, at)
      at = parent !== undefined && startedAfter(at, parent) ? parent : undefined
    }
    if (at?.pid === worfy && each.pid !== worfy && !each.main) commands.set(each.pid, each.started)
  }
  return commands
}

/**
 * Which of `commands` (commandsOf) worfy left behind: they still run in this list, the same ones by pid, start and
 * program, and their parent is gone. Each as { pid, line, tree }; `tree` says that `taskkill /T` takes only programs of
 * the copy the command started. Not with a shell or another program below it: an agent may have started that, and it
 * works on. Nor with a process older than its "parent": Windows keeps the pid of a parent that is gone, so it is no child.
 */
export function leftBehind(platform, targets, listing, commands, spell = (path) => path) {
  const rows = processRows(platform, targets, listing, spell)
  const byPid = rowsByPid(rows)
  const orphan = (each) => {
    if (each.ppid === null) return false
    const parent = parentIn(byPid, each)
    return parent === undefined || (each.started !== null && parent.started !== null && parent.started > each.started)
  }
  const ownTree = (root) => {
    const tree = new Set([root])
    for (const each of tree) {
      for (const child of rows) {
        if (child.ppid !== each.pid || child === each) continue
        if (!child.program || !startedAfter(child, each)) return false
        tree.add(child)
      }
    }
    return true
  }
  return rows
    .filter((each) => each.program && !each.main && each.started !== null && commands.get(each.pid) === each.started && orphan(each))
    .map((each) => ({ pid: each.pid, line: each.line, tree: ownTree(each) }))
}

/** The lines of a process list that show the copy running (copyProcesses). */
export function runningCopies(platform, targets, listing, spell = (path) => path) {
  return copyProcesses(platform, targets, listing, { spell }).map((each) => each.line)
}

/**
 * Why a folder that is already at a Windows target is not replaced, or null. Only a folder that
 * holds worfy.exe, or an empty one, is taken for an earlier copy — everything in such a folder is
 * removed with it. A folder with the uninstaller of worfy is a worfy the installer put there,
 * wherever it is and however its path is written, never a copy. `names` are the names in it.
 */
export function notACopy(names) {
  const lower = names.map((name) => name.toLowerCase())
  if (lower.includes(`uninstall ${APP}.exe`)) return `it holds "Uninstall ${APP}.exe": the installer of ${APP} put it there, it is not a stable copy. Give another folder.`
  if (names.length === 0 || lower.includes(`${APP}.exe`)) return null
  return `it holds no ${APP}.exe, so it is not an earlier stable copy. Remove it yourself, or give another folder.`
}

/** The name of what a run with this pid keeps next to the target: its unfinished copy (`installing`), or the earlier copy it moved aside (`replaced`). */
export function leftoverName(base, kind, pid) {
  return `${base}.${kind}-${pid}`
}

/**
 * What an interrupted run left next to the target. `names` are the names in the folder of the
 * target, `base` the name of the target, `alive` says whether a process with a pid runs.
 * Answers, in the order of the text of the names, whatever order the file system lists them in:
 *   - `installing`: unfinished copies, `<base>.installing-<pid>` — to remove;
 *   - `replaced`: earlier copies moved aside, `<base>.replaced-<pid>` — to put back or to remove;
 *   - `kept`: names of either kind whose pid is a running process — another install may be at
 *     work, they are left alone.
 * Only a name of leftoverName counts, with a number a process can have: `…replaced-20261012` is
 * somebody's own folder.
 */
export function leftovers(names, base, alive) {
  const answer = { installing: [], replaced: [], kept: [] }
  for (const name of [...names].sort()) {
    for (const kind of ['installing', 'replaced']) {
      const prefix = leftoverName(base, kind, '')
      if (!name.startsWith(prefix)) continue
      const digits = name.slice(prefix.length)
      if (!/^[1-9]\d*$/.test(digits) || Number(digits) > MAX_PID) continue
      answer[alive(Number(digits)) ? 'kept' : kind].push(name)
    }
  }
  return answer
}

/**
 * How the app is built. On Windows pnpm is pnpm.cmd, and Node does not start a .cmd without a
 * shell; a shell gets the whole line as one text (Node 24 warns about arguments passed next to it).
 */
export function buildCommand(platform) {
  return platform === 'win32' ? { command: 'pnpm package', args: [], shell: true } : { command: 'pnpm', args: ['package'], shell: false }
}

/** The command that downloads the Electron of `node_modules/electron` again. */
export const ELECTRON_INSTALL = 'node node_modules/electron/install.js'

/**
 * Why the Electron that `pnpm package` packs is not there, or null when it is. electron-builder.yml
 * takes it from node_modules/electron/dist (electronDist), and the postinstall of the electron
 * package downloads it there: install.js extracts the build into dist and, last, writes path.txt
 * with the path of the program inside dist. A postinstall that did not download it (several
 * installs at once, 2026-10-19) leaves dist empty or missing and no path.txt, and electron-builder
 * fails late with "electronDist does not exist". `exists` says whether a path is there, `read`
 * reads a text file. On Windows path.txt says electron.exe; on macOS
 * Electron.app/Contents/MacOS/Electron. The Update build keeps a copy (electronBinary of
 * src/main/update/electron-binary.ts); test/unit/update-electron-binary.test.ts runs both.
 */
export function electronMissing(platform, repo, exists = existsSync, read = (file) => readFileSync(file, 'utf8')) {
  const rules = rulesOf(platform)
  const electron = rules.join(repo, 'node_modules', 'electron')
  if (!exists(electron)) return `${electron} is not there: run pnpm install in ${repo}, then run this again.`
  // install.js writes path.txt last: with none, the download did not finish.
  const pathTxt = rules.join(electron, 'path.txt')
  const program = exists(pathTxt) ? read(pathTxt).trim() : ''
  if (program !== '' && exists(rules.join(electron, 'dist', program))) return null
  return `the Electron that pnpm package packs is not in ${rules.join(electron, 'dist')}: its download after pnpm install did not finish. Run \`${ELECTRON_INSTALL}\` in ${repo}, then run this again.`
}

/** Builds the app in the repository; throws when Electron is missing, or the build cannot run or fails. */
function packageApp(platform, repo) {
  // Before the build, which takes minutes and ends on this with a less clear message.
  const missing = electronMissing(platform, repo)
  if (missing !== null) fail(missing)
  const { command, args, shell } = buildCommand(platform)
  const built = spawnSync(command, args, { cwd: repo, stdio: 'inherit', shell })
  if (built.error) fail(`could not run pnpm package: ${built.error.message}`)
  if (built.status !== 0) fail(`pnpm package exited with ${built.status}`)
}

/**
 * The app `pnpm package` left in `dist`, or an Error. `names` are the names in `dist`, `exists`
 * says whether a path is there. Windows: dist\win-unpacked. macOS: the one folder of dist whose
 * name starts with `mac` and that holds worfy.app.
 */
export function builtApp(platform, dist, names, exists) {
  const rules = rulesOf(platform)
  if (platform === 'win32') {
    const source = rules.join(dist, 'win-unpacked')
    if (!exists(source)) fail('expected dist\\win-unpacked after the build, and it is not there')
    return source
  }
  const found = names.filter((name) => name.startsWith('mac') && exists(rules.join(dist, name, `${APP}.app`)))
  if (found.length !== 1) fail(`expected exactly one dist/mac*/${APP}.app after the build, found ${found.length}`)
  return rules.join(dist, found[0], `${APP}.app`)
}

/**
 * Puts the new copy at the target. The copy that is there is moved aside first, and stays whole
 * until the new one has taken its place: a step that fails leaves it at the target, or puts it
 * back. Answers the path of the earlier copy to remove, or null when there was none. `files` is
 * `{ there, rename }`: whether something is at a path (a link counts, wherever it leads), and a move.
 */
export function swapIn({ staging, target, aside }, files) {
  const reason = (error) => (error instanceof Error ? error.message : String(error))
  const had = files.there(target)
  if (had) {
    try {
      files.rename(target, aside)
    } catch (error) {
      fail(`the copy at ${target} could not be moved aside (${reason(error)}): a program may hold a file of it open. It is left as it was`)
    }
  }
  try {
    files.rename(staging, target)
  } catch (error) {
    if (!had) fail(`the new copy could not be put at ${target} (${reason(error)})`)
    try {
      files.rename(aside, target)
    } catch (again) {
      fail(`the new copy could not be put at ${target} (${reason(error)}), and the copy that was there could not be put back (${reason(again)}): it is at ${aside}`)
    }
    fail(`the new copy could not be put at ${target} (${reason(error)}); the copy that was there is back in place`)
  }
  return had ? aside : null
}

/** Launch Services' own tool: it registers a bundle, and with it the bundle's icon. */
export const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'

/** The command that registers the installed copy with Launch Services; null off macOS, which has none. */
export function registerCommand(platform, target, env) {
  if (platform !== 'darwin') return null
  return { command: env.WORFY_STABLE_LSREGISTER || LSREGISTER, args: ['-f', target] }
}

/** How long --wait-pid waits for the process to quit, and how often it looks. */
export const WAIT_LIMIT_MS = 120_000
export const WAIT_EVERY_MS = 500
/** How long a command worfy left behind may take to end by itself, and then after SIGTERM (worfy-polish ticket 575). */
export const LEFT_GRACE_MS = 20_000
export const LEFT_KILL_MS = 5_000
/** How often the processes are listed while worfy quits; PowerShell takes about a second for a list. */
const listEvery = (platform) => (platform === 'win32' ? 5_000 : 1_000)

/**
 * The flags and the target of a run: `{ options, problem }`. `problem` is the reason the arguments
 * are refused, or null; `options` holds what was read all the same, so a refusal still knows where
 * its --result goes and whether to --relaunch.
 */
export function parseArgs(argv) {
  const options = { target: undefined, waitPid: undefined, keepPrevious: false, rollback: false, relaunch: false, result: undefined }
  const targets = []
  let problem = null
  const refuse = (why) => {
    if (problem === null) problem = why
  }
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at]
    if (arg === '--keep-previous') options.keepPrevious = true
    else if (arg === '--rollback') options.rollback = true
    else if (arg === '--relaunch') options.relaunch = true
    else if (arg === '--wait-pid' || arg === '--result') {
      const value = argv[at + 1]
      at++
      if (value === undefined || value === '') refuse(`${arg} needs a value`)
      else if (arg === '--result') options.result = value
      else if (!/^[1-9]\d*$/.test(value) || Number(value) > MAX_PID) refuse(`--wait-pid needs the number of a process, got: ${value}`)
      else options.waitPid = Number(value)
    } else if (arg.startsWith('--')) refuse(`unknown option ${arg}`)
    else targets.push(arg)
  }
  if (targets.length > 1) refuse(`expected at most one argument, the target path; got ${targets.length}`)
  options.target = targets[0]
  if (options.rollback && options.keepPrevious) refuse('--rollback and --keep-previous do not go together')
  return { options, problem }
}

/**
 * Where --keep-previous keeps the copy it replaced, and its file: next to the target, under the name of
 * the target without .app and with .previous — worfy-stable.previous and worfy-stable.previous.json for
 * the default target on either system. On macOS the kept copy is no .app, so Launch Services and
 * Spotlight do not offer it as a second worfy.
 */
export function previousPaths(platform, target) {
  const rules = rulesOf(platform)
  const stem = rules.join(rules.dirname(target), `${rules.basename(target).replace(/\.app$/, '')}.previous`)
  return { copy: stem, metadata: `${stem}.json` }
}

/**
 * Waits until no process has the pid: true once it is gone, false when it still runs after `limit`.
 * It looks at once, then every `every` ms. `alive` says whether a pid runs; `now` and `sleep` are the
 * clock and the pause, parameters for the tests.
 */
export function waitForExit(pid, alive, { now = Date.now, sleep = pause, limit = WAIT_LIMIT_MS, every = WAIT_EVERY_MS } = {}) {
  const deadline = now() + limit
  for (;;) {
    if (!alive(pid)) return true
    const left = deadline - now()
    if (left <= 0) return false
    sleep(Math.min(every, left))
  }
}

/**
 * Waits until no process of the copy runs (worfy-polish ticket 53): the Claude Code of a Session, a
 * child of worfy, may still be quitting when worfy itself (--wait-pid) is gone. `look` answers the
 * processes of the copy that run (the lines of runningCopies). Answers [] once there are none, else
 * those that still run after `limit`. It looks at once, then every `every` ms, as waitForExit does.
 */
export function waitForCopyToQuit(look, { now = Date.now, sleep = pause, limit = WAIT_LIMIT_MS, every = WAIT_EVERY_MS } = {}) {
  const deadline = now() + limit
  for (;;) {
    const running = look()
    if (running.length === 0) return []
    const left = deadline - now()
    if (left <= 0) return running
    sleep(Math.min(every, left))
  }
}

/** How long a process of the copy is named in a refusal at most: the whole line goes to stderr. */
const SHOWN_COMMAND = 60

/**
 * A line of runningCopies as `pid <pid> (<program> <flags>)`: the name of the program without its
 * folder, which is the copy's, and the command cut to SHOWN_COMMAND characters.
 */
export function describeProcess(line) {
  const named = programOf(line)
  if (named === null) return line.trim()
  const { pid, shown } = named
  return `pid ${pid} (${shown.length > SHOWN_COMMAND ? `${shown.slice(0, SHOWN_COMMAND - 1)}…` : shown})`
}

/** The pid of a line of runningCopies, the name of its program without the folder, and that name with the flags; null for a line without a pid. */
function programOf(line) {
  const match = /^\s*(\d+)\s+(.*)$/.exec(line)
  if (match === null) return null
  const [, pid, command] = match
  // The program ends where the first flag begins; its path may hold spaces ("worfy Helper (Renderer)").
  const flags = command.search(/ -/)
  const program = flags === -1 ? command : command.slice(0, flags)
  const name = program.slice(Math.max(program.lastIndexOf('/'), program.lastIndexOf('\\')) + 1)
  return { pid, name, shown: `${name}${flags === -1 ? '' : command.slice(flags)}` }
}

/**
 * The refusal when processes of the copy still run `limit` ms after worfy quit. What to do comes
 * first: a toast shows three lines of it (worfy-polish ticket 53). `retry` is that of startedOutside. Two
 * processes are named, the rest counted.
 */
export function copyStillRuns(running, retry, limit = WAIT_LIMIT_MS) {
  const named = running.slice(0, 2).map(describeProcess).join(', ')
  const more = running.length > 2 ? ` and ${running.length - 2} more` : ''
  return `the stable copy still ran ${limit / 1000} s after worfy quit: quit it, then ${retry}. Nothing was changed. Still running: ${named}${more}`
}

/** True for a line of runningCopies whose program is the bundled Codex (`codex`, `codex resume`, codex.exe). */
const isCodex = (line) => /^codex(\.exe)?( |$)/i.test(programOf(line)?.name ?? '')

/**
 * The refusal when processes of the copy were started outside worfy (copyProcesses; worfy-polish
 * ticket 58): mostly the bundled Codex a user runs in a terminal, as the dialog of the Codex hooks
 * tells them to. It is refused at once, not waited for: it quits only when the user closes it, and
 * the copy is not replaced under it (Windows keeps the files of a running program busy; macOS lets the
 * folder go, but that Codex runs its own binary again, from a path the swap changes). `retry` is what
 * to do again ("press Restart now again"). What to do comes first, as in copyStillRuns.
 */
export function startedOutside(outside, retry) {
  const pids = (lines) => `pid${lines.length > 1 ? 's' : ''} ${lines.map((line) => programOf(line)?.pid ?? line.trim()).join(', ')}`
  if (outside.every(isCodex)) return `Codex is open in a terminal (${pids(outside)}): close it, then ${retry}. Nothing was changed.`
  const named = outside.slice(0, 2).map(describeProcess).join(', ')
  const more = outside.length > 2 ? ` and ${outside.length - 2} more` : ''
  return `a program of the stable copy runs outside worfy, in a terminal perhaps: close it, then ${retry}. Nothing was changed. Running: ${named}${more}`
}

/**
 * The command that starts what is at the target (--relaunch): `open <target>` on macOS, the worfy.exe
 * of the target on Windows; null elsewhere. WORFY_STABLE_LAUNCH=<program> gives `<program> <target>`
 * on any system.
 */
export function launchCommand(platform, target, env) {
  if (env.WORFY_STABLE_LAUNCH) return { command: env.WORFY_STABLE_LAUNCH, args: [target] }
  if (platform === 'darwin') return { command: 'open', args: [target] }
  if (platform === 'win32') return { command: win32.join(target, `${APP}.exe`), args: [] }
  return null
}

/** Starts a program that outlives this script; throws when it cannot be started. */
function startDetached(command, args) {
  const child = spawn(command, args, { detached: true, stdio: 'ignore' })
  // A program that is not there is reported here by the missing pid; its 'error' comes later, when
  // nobody listens any more, and would end this script with an unhandled error.
  child.on('error', () => {})
  child.unref()
  if (child.pid === undefined) fail(`${command} could not be started`)
}

/** A time as the metadata file writes it: UTC, to the second. */
export function stamp(ms) {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z')
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (result.error) fail(`could not run ${command}: ${result.error.code === 'ETIMEDOUT' ? `no answer in ${options.timeout} ms` : result.error.message}`)
  if (result.status !== 0) fail(`${command} ${args.join(' ')} exited with ${result.status}${result.stderr ? `:\n${result.stderr}` : ''}`)
  return result.stdout ?? ''
}

/** How long each program of the deploy mark may take: a mark that hangs must not hold the install. */
const MARK_TIMEOUT_MS = 30_000
const GITHUB_ORIGIN = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/

/**
 * Marks the installed commit as deployed: the commit status `deploy: success` on GitHub, which the Deploy
 * Stage of the board waits for (ADR-0067). Only in Full mode (the profile of the repository, through its own
 * harness/bin/profile), only for a copy built here from a clean tree — a prebuilt app or uncommitted changes
 * are not the commit — and only when origin is on GitHub. gh runs as the profile's github.account when the
 * environment has no GH_TOKEN; WORFY_STABLE_GH names another gh. The install matters more than the mark: every
 * reason not to set it, a missing gh among them, is the line "deploy mark skipped: …", never an error. A prebuilt
 * app gives no line at all (null): that path is the tests' (WORFY_STABLE_PREBUILT), and it was never a deploy.
 * `exec` runs a program the way spawnSync does; the tests give a stand-in.
 */
export function markDeploy({ repo, commit, dirty, prebuilt, env }, exec = spawnSync) {
  const skipped = (why) => `install-stable: deploy mark skipped: ${why}`
  if (prebuilt) return null
  if (dirty) return skipped(`the tree has uncommitted changes, so the copy is not commit ${commit.slice(0, 7)}`)
  const call = (command, args, callEnv = env) => exec(command, args, { encoding: 'utf8', timeout: MARK_TIMEOUT_MS, env: callEnv })
  const said = (result) => (result.error?.message ?? String(result.stderr ?? '').trim().split('\n')[0]) || `exit ${result.status}`
  const profile = call(process.execPath, [join(repo, 'harness', 'bin', 'profile'), '-C', repo, '--json'])
  if (profile.error || profile.status !== 0) return skipped(`no project profile (${said(profile)})`)
  let found
  try {
    found = JSON.parse(profile.stdout)
  } catch {
    return skipped('the project profile is not JSON')
  }
  if (found?._resolved?.mode !== 'full') return skipped('the project is in Silent mode: its marks stay off GitHub')
  const origin = call('git', ['-C', repo, 'remote', 'get-url', 'origin'])
  const github = origin.status === 0 ? GITHUB_ORIGIN.exec(String(origin.stdout).trim()) : null
  if (github === null) return skipped('origin is not on GitHub')
  const [, owner, name] = github
  const gh = env.WORFY_STABLE_GH || 'gh'
  const ghEnv = { ...env }
  const account = found.github?.account
  if (!ghEnv.GH_TOKEN && typeof account === 'string' && account) {
    const token = call(gh, ['auth', 'token', '-u', account], ghEnv)
    if (token.error?.code === 'ENOENT') return skipped('gh is not installed')
    // Without a token of that account gh goes as its active account; a refusal then says so below.
    if (token.status === 0 && String(token.stdout).trim()) ghEnv.GH_TOKEN = String(token.stdout).trim()
  }
  const api = `repos/${owner}/${name}/statuses/${commit}`
  const set = call(gh, ['api', '-X', 'POST', api, '-f', 'state=success', '-f', 'context=deploy', '-f', 'description=installed as the stable copy'], ghEnv)
  if (set.error?.code === 'ENOENT') return skipped('gh is not installed')
  if (set.error || set.status !== 0) return skipped(`gh api ${api} failed (exit ${set.status}): ${said(set)}`)
  return `install-stable: deploy mark: deploy success on ${commit.slice(0, 7)} (${owner}/${name})`
}

export function processListing(platform) {
  if (platform !== 'win32') {
    // The start of a process is printed in the language of LC_TIME and in the time zone. Every other variable of the
    // language goes: LC_ALL would win over both below, and with one this machine does not know `ps` takes none of them. Not
    // LC_ALL=C: `ps` would print the letters of a path outside ASCII as codes, and a copy under such a home folder would not
    // be found in the list.
    const others = Object.entries(process.env).filter(([name]) => name !== 'LANG' && !name.startsWith('LC_'))
    const env = { ...Object.fromEntries(others), LC_TIME: 'C', LC_CTYPE: platform === 'darwin' ? 'UTF-8' : 'C.UTF-8', TZ: 'UTC' }
    return readableListing(run('ps', ['-axo', 'pid=,ppid=,lstart=,command='], { env, maxBuffer: 64 * 1024 * 1024 }))
  }
  // Windows PowerShell prints in the console code page unless told otherwise: a path with letters
  // outside it would not match.
  const script =
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, @{ Name = 'CreationDate'; Expression = { if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } } }, Name, ExecutablePath | ConvertTo-Json -Compress"
  const listing = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { maxBuffer: 64 * 1024 * 1024, timeout: LISTING_TIMEOUT_MS, windowsHide: true })
  // Some process always runs: an empty answer, or one that is not a list, says nothing about the copy.
  if (listing.trim() === '') fail('PowerShell printed no list of processes: whether the copy is running is not known')
  try {
    JSON.parse(listing)
  } catch (error) {
    fail(`the list of processes PowerShell printed could not be read (${error instanceof Error ? error.message : String(error)}): whether the copy is running is not known`)
  }
  return listing
}

/** True while a process with this pid is there: one of another user (EPERM) counts. */
function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/**
 * Ends a command worfy left behind: SIGTERM, or SIGKILL when `hard`; on Windows, which has no SIGTERM for it, taskkill,
 * with what the command started when `tree` (leftBehind). Throws when the system refuses.
 */
function endProcess(platform, pid, { hard, tree }) {
  if (platform !== 'win32') process.kill(pid, hard ? 'SIGKILL' : 'SIGTERM')
  else run(win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(pid), ...(tree ? ['/T'] : []), '/F'], { timeout: LISTING_TIMEOUT_MS, windowsHide: true })
}

/** True when something is at the path: a link counts, wherever it leads. */
function there(path) {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/**
 * Runs a step of the file system; on Windows, when the answer is "busy", tries again after a
 * moment, a few times: an antivirus or the indexer holds a file it has just seen for an instant.
 * (rmSync has `maxRetries` for that, but it is not used here, see removeTree.)
 */
function patiently(step) {
  for (let left = RETRIES; ; left--) {
    try {
      return step()
    } catch (error) {
      if (left === 0 || !['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES'].includes(error?.code)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS)
    }
  }
}

/** Blocks the thread for `ms`: this script is one synchronous run. */
function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Runs a removal on Windows until it goes, REMOVE_ROUNDS times at most. The walk has five waits
 * for a whole tree: the application needs that bound, a wait blocks its main process. This script
 * is a command in a terminal and has the time, so a removal that busy entries stopped is run
 * again, each run with its own waits: six files that are busy for one try each all go, as they
 * did when every entry had five tries of its own (before PR #257). Only a "busy" answer runs it
 * again; any other error ends it at once, and the last error is thrown.
 *
 * Before each new run it pauses RETRY_MS. The walk waits on unlink and rmdir, not on lstat and
 * readdir: a removal stopped by a busy lstat had spent no wait, and would be run again at once.
 * The walk's waits are made inside removeTree, between the marks, so this loop cannot tell
 * whether the run before waited: it pauses every time, 400 ms at most.
 *
 * `remove(path)` is the removal (removeTree in the script) and `wait(ms)` the pause; both are
 * parameters, as swapIn takes the file system, so a test runs this loop over a stand-in on any system.
 */
export function removeInRounds(path, remove, wait = pause) {
  for (let round = 1; ; round++) {
    try {
      return remove(path)
    } catch (error) {
      if (round >= REMOVE_ROUNDS || !['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES'].includes(error?.code)) throw error
      wait(RETRY_MS)
    }
  }
}

/**
 * Removes a folder of Windows with what is in it, and never what a link in it leads to: a link —
 * a symlink or a junction, at the path itself or anywhere below — is not a folder to lstat, and is
 * unlinked as the link it is. One junction is a folder to lstat: the one whose target is written
 * with the GUID of a volume (worfy-windows ticket 35). So a folder is first asked to go with one
 * rmdir, which removes such a junction as a link, and is listed only when the answer is "not
 * empty" and, when the volume of the folder it lies in is known, it is on that volume; an entry a
 * listing names and lstat does not see (such a junction whose volume is gone) is asked to go with
 * one rmdir (worfy-windows ticket 45), and so is a path given that lstat does not see. The price:
 * a folder that is busy
 * itself is waited for before its entries and keeps them when it stays busy; the next run of this
 * script removes what is left. rmSync is not used there. Under the Node Electron 44 carries —
 * the tests run this script under it — its `recursive` goes through a junction and empties the
 * folder behind it, and it refuses a read-only file with EPERM; a Node from nodejs.org, 22.13.0
 * or 24.21.0, does neither. unlinkSync removes a read-only file, a junction and a symlink under
 * all three.
 *
 * Off Windows the folder goes with rmSync, which never went through a link there. It does go into
 * a folder a volume is mounted on (worfy-windows ticket 44; measured on macOS: the files of the
 * volume were removed). So the folder is looked through first, and with a folder on another
 * volume than the folder it lies in the removal ends with the code EXDEV and nothing removed. A
 * part of the tree that cannot be looked at ends it the same way, with the error of the look,
 * which keeps its code, errno, syscall and path and says that nothing was removed; so does an
 * entry a listing names and lstat does not see, when a second listing still names it (on Linux a
 * name that is not valid UTF-8; worfy-windows ticket 47). A link given with a separator at its
 * end, `link/`, is the folder it leads to off Windows: that folder is emptied and removed, and the
 * link stays. The copy is given only the paths this script builds, with no such separator.
 */
// A copy of removeTree of src/main/storage/remove.ts (worfy-windows ticket 23): this script is one
// file with no import of its own. test/unit/remove-tree-copies.test.ts runs the copies and the module
// over the same trees.
// <remove-tree>
function removeTree(given) {
  // The waits are those of the whole removal, five in all: a folder of entries that stay busy
  // does not wait for each of them. They are made here and never taken from the caller: given
  // to forEach, this function gets the number of the entry as its second argument.
  return removeWalk(given, { waits: 5 })
}

// Off Windows, before anything is removed: the first folder, at the path or below it, that is on
// another volume than the folder it lies in, or null. A volume is mounted on such a folder; lstat
// calls it a plain folder, and rmSync would remove every file of that volume (measured on macOS,
// worfy-windows ticket 44). Reads and removes nothing; a link is not followed. What cannot be
// looked at is thrown: it may hold a mount point. "outer" is the volume of the folder the path
// lies in; for the path the caller gave it is asked as "path/..", which the system resolves.
// "folder" is the folder whose listing named the path; the path the caller gave has none.
function removeMounted(path, outer, folder) {
  const gone = (error) => Boolean(error) && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  let seen
  try {
    seen = lstatSync(path)
  } catch (error) {
    if (!gone(error)) throw error
    // An entry its folder has just listed, not there to lstat: gone meanwhile, or a name the
    // system does not read back (a name that is not UTF-8, on Linux, worfy-windows ticket 47).
    // The folder is listed once more; while it still names the entry, what that holds cannot be
    // seen.
    let listed
    try {
      listed = folder !== undefined && readdirSync(folder).includes(path.slice(folder.length + 1))
    } catch (again) {
      if (!gone(again)) throw again
      listed = false
    }
    if (listed) throw Object.assign(new Error(error.message + ': the folder it lies in still lists it, so what it holds cannot be looked at'), { code: error.code, errno: error.errno, syscall: error.syscall, path })
    return null
  }
  if (!seen.isDirectory()) return null
  let names
  try {
    if (seen.dev !== (outer === undefined ? lstatSync(path + '/..').dev : outer)) return path
    names = readdirSync(path)
  } catch (error) {
    // Gone meanwhile: nothing is there to be removed, or to be kept from it.
    if (gone(error)) return null
    throw error
  }
  for (const name of names) {
    // Under the text of the path given, as the folder itself, its ".." and rmSync are asked: join
    // would cut a ".." in that text, which the system resolves through a link.
    const found = removeMounted(path + '/' + name, seen.dev, path)
    if (found !== null) return found
  }
  return null
}

// "outer" is the volume of the folder the path lies in; the path the caller gave has none yet.
function removeWalk(given, patience, outer) {
  // Off Windows rmSync never went through a link. It does go into a volume mounted in the tree,
  // so the tree is looked through first, and with a mounted volume in it nothing is removed. The
  // walk is for Windows alone, and holds for a tree nobody else changes meanwhile.
  if (process.platform !== 'win32') {
    let mounted
    try {
      mounted = removeMounted(given)
    } catch (error) {
      // What the look could not see ends the removal before rmSync: its error, with its code and
      // its path, and words that name the path given and say so.
      throw Object.assign(new Error(error.message + '. Nothing of ' + given + ' was removed'), { code: error.code, errno: error.errno, syscall: error.syscall, path: error.path, cause: error })
    }
    if (mounted !== null) throw Object.assign(new Error('EXDEV: ' + mounted + ' is on another volume than the folder it lies in: a volume is mounted there. Nothing of ' + given + ' was removed'), { code: 'EXDEV', path: mounted })
    return rmSync(given, { recursive: true, force: true })
  }
  // Separators at the end go, but for the root of a disk: lstat follows a link written with one.
  const cut = given.replace(/[\\/]+$/, '')
  const path = cut === '' || cut.endsWith(':') ? given : cut
  const gone = (error) => Boolean(error) && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  let seen
  try {
    seen = lstatSync(path)
  } catch (error) {
    if (!gone(error)) throw error
    // An entry its folder lists, not there to lstat: a junction by GUID whose volume is gone
    // answers so (worfy-windows ticket 45), the path given too. One rmdir, which lists nothing,
    // whatever it answers: the rmdir of its folder tells what stays.
    try {
      rmdirSync(path)
    } catch {
      // Nothing is there, or it stays and its folder fails as "not empty".
    }
    return
  }
  const folder = seen.isDirectory()
  // Removes the entry itself and asks again while the answer is "busy"; the waits that are left
  // are those of the whole removal (removeTree). With "first", a folder that answers "not empty"
  // is not waited for: false says that it holds entries.
  const goes = (first) => {
    for (;;) {
      try {
        if (folder) rmdirSync(path)
        else unlinkSync(path)
        return true
      } catch (error) {
        const code = error && error.code
        if (code === 'ENOENT') return true
        if (first && code === 'ENOTEMPTY') return false
        if (patience.waits === 0 || !['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES'].includes(code)) throw error
        patience.waits -= 1
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
      }
    }
  }
  if (!folder) {
    goes(false)
    return
  }
  // A junction that leads to a volume by its GUID is a folder to lstat, and a listing of it reads
  // that volume (worfy-windows ticket 35). So a folder is listed only when it has answered "not
  // empty" to one rmdir and, when the volume of the folder it lies in is known, it is on that
  // volume. For the path the caller gave that volume is unknown when its parent is a link to lstat
  // or cannot be asked: then the first rmdir alone decides.
  let volume = outer
  if (volume === undefined) {
    try {
      // A parent that is a link to lstat (an ordinary junction, a symlink) answers with the
      // volume the link lies on, not the one this path is on: unknown then.
      const parent = lstatSync(join(path, '..'))
      if (parent.isDirectory()) volume = parent.dev
    } catch {
      // The parent cannot be asked: the first rmdir below still decides.
    }
  }
  if (volume !== undefined && seen.dev !== volume) {
    goes(false)
    return
  }
  if (goes(true)) return
  let names
  try {
    names = readdirSync(path)
  } catch (error) {
    if (gone(error)) return
    throw error
  }
  // An entry that cannot be removed does not end the walk: the first error is thrown at the end.
  let failed = null
  for (const name of names) {
    try {
      removeWalk(join(path, name), patience, seen.dev)
    } catch (error) {
      if (failed === null) failed = { error }
    }
  }
  if (failed !== null) throw failed.error
  goes(false)
}
// </remove-tree>

/**
 * The path as the disk spells it: no \\?\, links and subst drives followed, an 8.3 short name
 * (`C:\PROGRA~1`) written out. A path that is not there yet is spelled by the nearest folder above
 * it that is, with the rest as given.
 */
export function onDisk(path) {
  const rest = []
  for (let at = path; ; at = win32.dirname(at)) {
    try {
      return win32.join(realpathSync.native(at), ...rest)
    } catch {
      if (win32.dirname(at) === at) return path
      rest.unshift(win32.basename(at))
    }
  }
}

/** True when the path is a folder itself, not a link to one. */
function plainFolder(path) {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

/** True when the path is a file itself, not a link to one. */
function plainFile(path) {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

/** The file every whole build of worfy has, the last one the build writes: its time is the time of the build. */
function markerOf(platform, app) {
  const rules = rulesOf(platform)
  return platform === 'win32' ? rules.join(app, `${APP}.exe`) : rules.join(app, 'Contents', 'Info.plist')
}

/** True when a folder is at the path, not a link to one, and it holds the marker of a whole build. */
function wholeCopy(platform, path) {
  return plainFolder(path) && existsSync(markerOf(platform, path))
}

/** The message of an error, or what was thrown as text. */
const why = (error) => (error instanceof Error ? error.message : String(error))

/** The commit a metadata file names, or null when it names none or cannot be read. */
function commitIn(file) {
  try {
    const { commit } = JSON.parse(readFileSync(file, 'utf8'))
    return typeof commit === 'string' && commit !== '' ? commit : null
  } catch {
    return null
  }
}

/**
 * Writes the result of a run (--result). It is written whole under another name first and then
 * renamed, so a reader never sees half of it. A file that cannot be written does not change what the
 * run did: it is said on stderr.
 */
function writeResult(file, outcome) {
  const writing = `${file}.writing-${process.pid}`
  try {
    writeFileSync(writing, `${JSON.stringify(outcome, null, 2)}\n`)
    patiently(() => renameSync(writing, file))
  } catch (error) {
    process.stderr.write(`install-stable: the result could not be written to ${file} (${why(error)})\n`)
  }
}

/**
 * Installs the copy, or with --rollback puts the previous one back; answers the line to print. Throws
 * an Error with the reason otherwise. The flags are those of parseArgs; with --relaunch and --result
 * the start and the file come after either answer, the file last.
 * `build(platform, repo)` makes the app when no built one is given; packageApp by default.
 * `rename(from, to)` moves a copy in the swap; renameSync by default.
 * `removeFolder(path)` removes a copy, or what is left of one; removeTree by default. On Windows
 * removeInRounds runs it again while the answer is "busy"; elsewhere it is run once.
 * `listing(platform)` gives the list of processes runningCopies reads; processListing by default.
 * `alive(pid)`, `now()` and `sleep(ms)` are what --wait-pid asks and waits with; `start(command, args)`
 * starts the copy for --relaunch, detached. `end(platform, pid, { hard, tree })` ends a command worfy left behind.
 */
export function installStable(argv, deps = {}) {
  const { platform = process.platform, env = process.env, home = homedir(), start = startDetached } = deps
  const { options, problem } = parseArgs(argv)
  const outcome = { ok: false, action: options.rollback ? 'rollback' : 'install', commit: null, previous: null, notes: [] }
  // What the run has learnt by the time it ends, a refusal included: the target --relaunch starts, and
  // the place of the previous copy --result names.
  const known = { target: null, previous: null }
  let line = null
  let failure = null
  try {
    if (problem !== null) fail(problem)
    line = changeCopy(options, deps, outcome, known)
    outcome.ok = true
  } catch (error) {
    failure = error
  }
  const late = []
  // Refused before the target was checked (by its arguments, or by the target itself): what stands at
  // the target given, or at the default one, is started all the same.
  if (options.relaunch && known.target === null) known.target = rulesOf(platform).resolve(options.target ?? defaultTarget(platform, env, home))
  if (options.relaunch) {
    const launch = launchCommand(platform, known.target, env)
    if (!there(known.target)) late.push(`nothing is at ${known.target} to start`)
    else if (launch === null) late.push(`there is no way to start ${known.target} on ${platform}`)
    else {
      try {
        start(launch.command, launch.args)
      } catch (error) {
        late.push(`${known.target} could not be started (${why(error)})`)
      }
    }
  }
  outcome.notes.push(...late)
  // Only a whole copy is named: a half-removed one is no copy to roll back to.
  if (known.previous !== null) outcome.previous = wholeCopy(platform, known.previous) ? known.previous : null
  if (options.result !== undefined) {
    const { ok, action, commit, previous, notes } = outcome
    writeResult(options.result, failure === null ? { ok, action, commit, previous, notes } : { ok, action, commit, previous, reason: why(failure), notes })
  }
  if (failure !== null) {
    for (const each of late) process.stderr.write(`install-stable: ${each}\n`)
    throw failure
  }
  return `${line}${late.map((each) => `\ninstall-stable: ${each}`).join('')}`
}

/** The work of installStable between its arguments and its relaunch; `outcome` and `known` are filled as it goes. */
function changeCopy(options, { platform = process.platform, env = process.env, home = homedir(), repo = defaultRepo(), build = packageApp, rename = renameSync, removeFolder = removeTree, mark = markDeploy, listing = processListing, alive = processAlive, now = Date.now, sleep = pause, end = endProcess } = {}, outcome, known) {
  const rules = rulesOf(platform)
  const target = checkTarget(platform, options.target ?? defaultTarget(platform, env, home), env, home)
  known.target = rules.resolve(target)
  // The list of processes while worfy still runs (worfy-polish ticket 58): what descends from it then
  // is its own, also once it has quit and its children have lost their parent (copyProcesses). Read
  // before the wait; what it shows is read once the target's spellings are known (`own` below). A
  // list that cannot be read here leaves `own` empty: the chain of parents decides alone. The lists read
  // during the wait only add the commands worfy starts while it quits (`commands` below, ticket 575).
  const early = []
  let listedAt = 0
  const listWorfys = () => {
    listedAt = now()
    try {
      early.push(listing(platform))
    } catch {
      early.push(null)
    }
  }
  if (options.waitPid !== undefined) listWorfys()
  const sleepAndList = (wait) => {
    sleep(wait)
    if (now() - listedAt >= listEvery(platform)) listWorfys()
  }
  // The running worfy holds the files of the copy: nothing of the copy is looked at or changed before
  // it has quit. When it still runs at the limit, the list of processes decides (refuseIfRunning):
  // Windows gives a number out again, so the process may be another program by now, and no copy runs.
  const waited = options.waitPid === undefined || waitForExit(options.waitPid, alive, { now, sleep: sleepAndList })
  const prior = previousPaths(platform, known.target)
  known.previous = prior.copy
  if (options.rollback && !plainFolder(prior.copy)) fail(`there is no previous copy at ${prior.copy} to roll back to`)
  // A copy an interrupted removal left half is no copy: putting it at the target would remove the one that works.
  if (options.rollback && !wholeCopy(platform, prior.copy)) {
    fail(`the previous copy at ${prior.copy} is not a whole ${APP}: there is no ${rulesOf(platform).relative(prior.copy, markerOf(platform, prior.copy))} in it. Nothing was changed`)
  }
  /**
   * Removes a copy, or what is left of one. On Windows a removal that busy entries stopped is run
   * again (removeInRounds).
   *
   * Off Windows the removal is the same function, run once (worfy-windows ticket 44). Until then
   * this line called rmSync itself, with five tries of its own, and so went past the look for a
   * mounted volume that removeTree makes before rmSync: a copy with a volume mounted in it would
   * have lost the files of that volume. A removal there does not wait inside, so running it again
   * at once would be no wait either; what could not be removed is left and named, as on Windows.
   */
  const remove = (path) => (platform === 'win32' ? removeInRounds(path, removeFolder) : removeFolder(path))
  // A move of a copy or of its file; on Windows tried again while the answer is "busy".
  const move = platform === 'win32' ? (from, to) => patiently(() => rename(from, to)) : rename
  const parent = rules.dirname(rules.resolve(target))
  mkdirSync(parent, { recursive: true })
  // Both spellings of the target: a process started through a symlinked folder (/var -> /private/var
  // on macOS) shows the path it was started by.
  const logical = rules.join(rules.resolve(parent), rules.basename(target))
  const physical = rules.join(realpathSync(parent), rules.basename(target))
  const metadata = metadataPath(platform, logical)
  const spellings = new Set([logical, physical])
  known.target = logical

  if (platform === 'win32') {
    // The target as Windows spells it: a link to the installer's folder or a subst drive over it is
    // the installer's folder all the same. Both sides are spelled on disk, also when worfy is not
    // installed yet. A process shows the path it was started by (a `subst` drive stays a drive
    // letter), so runningCopies spells that path on disk too.
    const real = onDisk(logical)
    checkTarget(platform, real, env, home, onDisk(installerDir(env, home)))
    spellings.add(real)
    if (existsSync(logical)) {
      const reason = statSync(logical).isDirectory() ? notACopy(readdirSync(logical)) : 'it is a file, not a folder.'
      if (reason !== null) fail(`${logical} is there already, and ${reason}`)
    }
  }

  const spell = platform === 'win32' ? onDisk : undefined
  const [first = null] = early
  const own = new Set(first === null ? [] : copyProcesses(platform, [...spellings], first, { spell, worfy: options.waitPid }).filter((each) => !each.outside).map((each) => each.pid))
  const commands = new Map(early.flatMap((list) => (list === null ? [] : [...commandsOf(platform, [...spellings], list, options.waitPid, spell)])))
  const retry = options.waitPid === undefined ? 'run this again' : options.rollback ? 'press Roll back again' : 'press Restart now again'

  // The refusal of a copy that did not run a moment ago. Under --wait-pid it is worfy, opened by hand too early: it
  // needs no quit, since the restart it is told to ask for again quits it.
  const opened = () =>
    options.waitPid === undefined
      ? `the stable copy at ${logical} is running. Quit it (stop Autopilot first, or wait for the gap between waves), then run this again.`
      : `worfy was opened before the restart had ended: ${retry}. Nothing was changed.`

  // The main program of the copy without arguments, not there while the worfy of --wait-pid ran. With arguments it may be
  // a child of that worfy: the same program runs scripts as node. Windows lists no arguments, so there none is known.
  const openedByHand = (each) => platform !== 'win32' && !own.has(each.pid) && [...spellings].some((spelling) => each.line === `${each.pid} ${spelling}/Contents/MacOS/${APP}`)

  // worfy has quit, and a command it ran from the copy hangs: the limit of that command was worfy's, so nobody ends it
  // (worfy-polish ticket 575). After LEFT_GRACE_MS it is asked to end, LEFT_KILL_MS later it is killed. Right before each
  // signal the processes are listed again: the pid may be another program's by then. The lines go to restart.log.
  let quitAt = null
  const asked = new Map()
  const endLeftBehind = (list) => {
    quitAt ??= now()
    if (now() - quitAt < LEFT_GRACE_MS) return
    for (const { pid } of leftBehind(platform, [...spellings], list, commands, spell)) {
      const before = asked.get(pid)
      if (before !== undefined && (before.hard || now() - before.at < LEFT_KILL_MS)) continue
      const hard = before !== undefined
      const found = leftBehind(platform, [...spellings], listing(platform), commands, spell).find((each) => each.pid === pid)
      if (found === undefined) continue
      asked.set(pid, { at: now(), hard })
      const name = `${describeProcess(found.line)}, a command worfy left behind,`
      try {
        end(platform, pid, { hard, tree: found.tree })
        process.stderr.write(`install-stable: ${name} did not end by itself: ${platform === 'win32' ? 'taskkill' : hard ? 'SIGKILL' : 'SIGTERM'} sent\n`)
      } catch (error) {
        process.stderr.write(`install-stable: ${name} could not be ended (${why(error)})\n`)
      }
    }
  }

  // `wait`: worfy has quit (--wait-pid), and its children get WAIT_LIMIT_MS to quit too (worfy-polish ticket 53).
  // A process of the copy started outside worfy is not waited for: it is refused at once, by name (ticket 58).
  const refuseIfRunning = (wait = false) => {
    const look = () => {
      const list = listing(platform)
      const found = copyProcesses(platform, [...spellings], list, { spell, own, worfy: options.waitPid })
      const lines = found.map((each) => each.line)
      const outside = found.filter((each) => each.outside).map((each) => each.line)
      if (outside.length > 0) {
        process.stderr.write(`${lines.join('\n')}\n`)
        fail(startedOutside(outside, retry))
      }
      // worfy opened by hand while its children quit is not waited for either: it does not quit by itself.
      if (wait && found.some(openedByHand)) {
        process.stderr.write(`${lines.join('\n')}\n`)
        fail(opened())
      }
      if (wait) endLeftBehind(list)
      return lines
    }
    const running = wait ? waitForCopyToQuit(look, { now, sleep }) : look()
    if (running.length === 0) {
      if (!waited && !outcome.notes.some((each) => each.startsWith(`process ${options.waitPid} `))) {
        outcome.notes.push(`process ${options.waitPid} still ran after ${WAIT_LIMIT_MS / 1000} s, but no copy at ${logical} runs: it is taken for another program with that number`)
      }
      return
    }
    process.stderr.write(`${running.join('\n')}\n`)
    if (!waited) fail(`process ${options.waitPid} is still running after ${WAIT_LIMIT_MS / 1000} s: nothing was changed`)
    if (wait) fail(copyStillRuns(running, retry))
    fail(opened())
  }

  // Before the build, so a refusal costs nothing; again before the copy, since the copy may have
  // been started while the build ran; and right before the swap, since a copy of the app takes a
  // while too (worfy-polish ticket 531). Only the first one waits: a copy started during the build
  // was started by someone.
  refuseIfRunning(options.waitPid !== undefined && waited)

  // The build to install; a rollback has none, the copy it puts back lies next to the target.
  const prepare = () => {
    let source
    if (env.WORFY_STABLE_PREBUILT) {
      source = env.WORFY_STABLE_PREBUILT
      if (!existsSync(source) || !statSync(source).isDirectory()) fail(`WORFY_STABLE_PREBUILT is not a folder: ${source}`)
    } else {
      build(platform, repo)
      const dist = rules.join(repo, 'dist')
      source = builtApp(platform, dist, existsSync(dist) ? readdirSync(dist) : [], existsSync)
    }
    const marker = markerOf(platform, source)
    if (!existsSync(marker)) fail(`${source} does not look like a built ${APP}: there is no ${rules.relative(source, marker)} in it`)

    const commit = run('git', ['-C', repo, 'rev-parse', 'HEAD']).trim()
    // Untracked files count: the build bundles a new source file whether git tracks it or not.
    const dirty = run('git', ['-C', repo, 'status', '--porcelain']).trim() !== ''
    const builtAt = stamp(statSync(marker).mtimeMs)
    const installedAt = stamp(Date.now())

    refuseIfRunning()
    return { source, commit, dirty, builtAt, installedAt }
  }
  const built = options.rollback ? null : prepare()

  // Copy next to the target first, then swap: an interrupted copy never leaves half an app at the
  // target path. The swap moves the earlier copy aside before the new one takes its place, and
  // removes it last: when a step fails — on Windows a folder cannot be renamed or removed while a
  // file in it is open — the earlier copy is still whole, and goes back.
  const folder = rules.dirname(logical)
  const base = rules.basename(logical)
  const notes = outcome.notes

  // What a run that was interrupted left next to the target — only now, when there is a build to
  // install or a copy to put back: a run that is refused changes nothing. Its unfinished copy is removed; an earlier copy
  // it had moved aside goes back to the target when nothing took its place. Only a real folder with
  // such a name is taken: a file or a link of that name is somebody's own. A name with the pid of
  // this run is a leftover too: no other run has this pid now. What cannot be cleared is named and
  // left, and the run goes on. What is cleared is named as well: its name is all that says it was
  // the script's. Of two copies moved aside, the first by name goes back (the order of leftovers).
  const left = leftovers(readdirSync(folder), base, (pid) => pid !== process.pid && processAlive(pid))
  for (const name of left.kept) notes.push(`${rules.join(folder, name)} is left alone: a running process has the pid in its name. If no install is running, remove it by hand`)
  for (const name of [...left.installing, ...left.replaced]) {
    const path = rules.join(folder, name)
    if (!plainFolder(path)) continue
    try {
      if (left.replaced.includes(name) && !there(logical)) {
        rename(path, logical)
        notes.push(`${path}, a copy an earlier run had moved aside, is back at ${logical}`)
      } else {
        remove(path)
        notes.push(`${path}, left by an earlier run, is removed`)
      }
    } catch (error) {
      notes.push(`${path}, left by an earlier run, could not be cleared (${why(error)}): remove it by hand`)
    }
  }

  // Notification Center shows the icon of the bundle that Launch Services has for the bundle id,
  // and keeps it: the first copies of dev.worfy.app had Electron's icon. The copy is registered
  // anew, and its modification time is now, not the build's (ditto keeps that one), so a cache
  // that knows the bundle by its time reads the icon again. Nothing inside the copy is written.
  const register = () => {
    const registration = registerCommand(platform, logical, env)
    if (registration === null) return
    try {
      const now = new Date()
      utimesSync(logical, now, now)
      run(registration.command, registration.args, { timeout: REGISTER_TIMEOUT_MS })
    } catch (error) {
      notes.push(`Launch Services could not be told about ${logical} (${why(error)}): notifications and the Dock may keep the icon of an earlier worfy until it is registered`)
    }
  }
  const noted = () => notes.map((each) => `\ninstall-stable: ${each}`).join('')

  const staging = rules.join(folder, leftoverName(base, 'installing', process.pid))
  const aside = rules.join(folder, leftoverName(base, 'replaced', process.pid))

  // --rollback: the previous copy takes the place of the copy at the target the way a new build does,
  // so a step that fails puts the copy that was there back. Then the copy it rolled back from goes,
  // and the file of the previous copy replaces the file of that one.
  const rollBack = () => {
    if (there(logical) && there(aside)) fail(`${aside} is in the way: this run needs that name, and what lies there is not a leftover it could clear. Remove it by hand, then run this again.`)
    refuseIfRunning()
    let earlier
    try {
      earlier = swapIn({ staging: prior.copy, target: logical, aside }, { there, rename: move })
    } catch (error) {
      fail(`the previous copy could not be put back: ${why(error)}`)
    }
    if (earlier !== null) {
      try {
        remove(earlier)
      } catch (error) {
        notes.push(`the copy rolled back from could not be removed and is left at ${earlier} (${why(error)}); the next run removes it`)
      }
    }
    try {
      if (plainFile(prior.metadata)) move(prior.metadata, metadata)
      else if (plainFile(metadata)) unlinkSync(metadata)
    } catch (error) {
      fail(`the previous copy is back at ${logical}, but its file ${prior.metadata} could not take the place of ${metadata} (${why(error)})`)
    }
    register()
    outcome.commit = commitIn(metadata)
    const details = existsSync(metadata) ? `, details in ${metadata}` : ': no file names its build'
    return `install-stable: rolled back ${logical} to ${outcome.commit === null ? 'the previous copy' : `commit ${outcome.commit.slice(0, 7)}`}${details}${noted()}`
  }

  // --keep-previous: the earlier copy, moved aside by the swap, goes to the place of the previous copy
  // instead of being removed, and its file with it, before the new file is written. The copy kept
  // before goes first: it is moved to the name of this run's unfinished copy (free again once the swap
  // is done) and removed there, so the name of the previous copy never holds a copy a removal stopped
  // half way; what is left under that name the next run removes. What cannot be done is named, and
  // the install stands.
  const keep = (earlier) => {
    try {
      if (there(prior.copy)) {
        if (there(staging)) fail(`${staging} is in the way of the copy kept before`)
        move(prior.copy, staging)
        try {
          remove(staging)
        } catch (error) {
          notes.push(`the copy kept before could not be removed and is left at ${staging} (${why(error)}); the next run removes it`)
        }
      }
      move(earlier, prior.copy)
    } catch (error) {
      notes.push(`the earlier copy could not be kept at ${prior.copy} (${why(error)}) and is left at ${earlier}; the next run removes it`)
      return
    }
    try {
      if (plainFile(metadata)) move(metadata, prior.metadata)
      else if (plainFile(prior.metadata)) unlinkSync(prior.metadata)
    } catch (error) {
      notes.push(`the file of the earlier copy could not be kept at ${prior.metadata} (${why(error)})`)
    }
    notes.push(`the earlier copy is kept at ${prior.copy}`)
  }

  try {
    if (built === null) return rollBack()
    const { source, commit, dirty, builtAt, installedAt } = built
    // Nothing may lie at the names this run uses. A real folder of such a name was cleared
    // above; what is there now is a file, a link, or a folder that could not be cleared. The copy
    // would go into that folder, or through the link into the folder it leads to. The name of the
    // copy moved aside is used only when a copy is at the target.
    for (const path of there(logical) ? [staging, aside] : [staging]) {
      if (there(path)) fail(`${path} is in the way: this run needs that name, and what lies there is not a leftover it could clear. Remove it by hand, then run this again.`)
    }

    let earlier
    try {
      // ditto keeps the bundle's signature, extended attributes and symlinks intact. On Windows the
      // build is copied from its real folder: cpSync would copy a link to it as a link.
      if (platform === 'win32') cpSync(realpathSync(source), staging, { recursive: true })
      else run('ditto', [source, staging])
      refuseIfRunning()
      earlier = swapIn({ staging, target: logical, aside }, { there, rename: move })
    } finally {
      try {
        remove(staging)
      } catch (error) {
        // Not instead of the reason the install failed for.
        process.stderr.write(`install-stable: the unfinished copy could not be removed and is left at ${staging} (${why(error)}); the next run removes it\n`)
      }
    }

    // The earlier copy goes before the file is written: when the file cannot be, a whole copy does not stay aside.
    if (earlier !== null && options.keepPrevious) keep(earlier)
    else if (earlier !== null) {
      try {
        // A link at the target (a symlink, a junction) is removed as a link: what it led to stays.
        remove(earlier)
      } catch (error) {
        notes.push(`the earlier copy could not be removed and is left at ${earlier} (${why(error)}); the next run removes it`)
      }
    }
    register()
    try {
      writeFileSync(metadata, `${JSON.stringify({ commit, dirty, builtAt, installedAt, source }, null, 2)}\n`)
    } catch (error) {
      const old = plainFile(metadata) ? 'the file still names the build that was there before' : 'no file names the build of this copy'
      fail(`the copy is installed at ${logical}, but ${metadata} could not be written (${why(error)}): ${old}`)
    }
    outcome.commit = commit
    const note = noted()
    // Last, once the copy and its file are in place: the mark says this commit is what the copy runs.
    // An Update (--keep-previous) sets none: its user has no gh allowed to set commit statuses (worfy-update spec, R7).
    let marked = null
    if (!options.keepPrevious) {
      try {
        marked = mark({ repo, commit, dirty, prebuilt: Boolean(env.WORFY_STABLE_PREBUILT), env })
      } catch (error) {
        marked = `install-stable: deploy mark skipped: ${why(error)}`
      }
    }
    return `install-stable: installed ${logical} (commit ${commit.slice(0, 7)}${dirty ? ', uncommitted changes' : ''}), details in ${metadata}${note}${marked ? `\n${marked}` : ''}`
  } catch (error) {
    // The notes are not lost with the run: they name what it left on the disk, and what it cleared.
    for (const each of notes) process.stderr.write(`install-stable: ${each}\n`)
    throw error
  }
}

/** The repository this script lies in. */
function defaultRepo() {
  return dirname(dirname(fileURLToPath(import.meta.url)))
}

/** Run as a script, not imported (the test imports the functions above). */
function runAsScript() {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (runAsScript()) {
  try {
    process.stdout.write(`${installStable(process.argv.slice(2))}\n`)
  } catch (error) {
    process.stderr.write(`install-stable: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}

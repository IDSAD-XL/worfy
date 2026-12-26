// Shared helpers of the worfy-accounts ticket 01 spike: two Claude Code sign-ins (CLAUDE_CONFIG_DIR) and two Codex
// sign-ins (CODEX_HOME) on one Machine, run by the owner himself (spike/README.ru.md). Throwaway code: the spike keeps
// only the answers in the ticket's «Итог».
//
// Rules every script of the folder keeps:
//   - it refuses to run unless SPIKE_OWNER_PRESENT=1, so no agent starts a real Claude Code or Codex by accident;
//   - it never prints a token, a Keychain secret, an e-mail or an organisation: every line goes through say(), which
//     puts the label ("Personal", "Work") in place of each e-mail and organisation seen in this run, masks any other
//     e-mail and the home folder;
//   - each verdict is one line, also appended to the verdicts file, so the owner pastes one file at the end.
import { spawn } from 'node:child_process'
import console from 'node:console'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { clearTimeout, setTimeout } from 'node:timers'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const SPIKE_DIR = dirname(fileURLToPath(import.meta.url))
export const REPO_DIR = dirname(SPIKE_DIR)
export const LABELS = ['Personal', 'Work']
/** The working folder of every spike process: one fixed path, so a resume finds its conversation. */
export const WORK_DIR = join(tmpdir(), 'worfy-spike-cwd')
/** Where every verdict line goes as well, for the owner to paste at the end. */
export const VERDICTS_FILE = join(tmpdir(), 'worfy-spike-verdicts.txt')
/** The state between two runs of check 1 (times and credential stamps only, never an identity). */
export const STATE_FILE = join(tmpdir(), 'worfy-spike-state.json')

/**
 * Variables a spike process never inherits: another sign-in, another folder, another endpoint, what the Claude Code
 * that opened this Terminal set for its children. CLAUDE_CODE_GIT_BASH_PATH stays: Claude Code on Windows refuses to
 * start without Git Bash.
 */
const DROPPED_ENV = /^(ANTHROPIC_.*|CLAUDE(?!_CODE_GIT_BASH_PATH$).*|CODEX_.*|OPENAI_API_KEY)$/u

// --- refusal and arguments -------------------------------------------------------------------------------------------

/** Stops with exit 2 unless the owner said he is at the Machine. */
export function requireOwner(script) {
  if (process.env.SPIKE_OWNER_PRESENT === '1') return
  console.error(`[spike] ${script}: refused. This script starts a real Claude Code or Codex with the owner's sign-ins.`)
  console.error('[spike] Only the owner runs it, with SPIKE_OWNER_PRESENT=1 (spike/README.ru.md).')
  process.exit(2)
}

/** `--name value` pairs and bare `--flag`s of argv; `--` ends them, the rest is `rest`. */
export function parseArgs(argv = process.argv.slice(2)) {
  const args = { rest: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--') {
      args.rest = argv.slice(i + 1)
      break
    }
    if (!arg.startsWith('--')) fail(`unexpected argument ${arg}`)
    const name = arg.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) args[name] = true
    else {
      args[name] = next
      i += 1
    }
  }
  return args
}

/** Prints the reason and stops with exit 2 (a wrong call, nothing was checked). */
export function fail(message) {
  console.error(say(`[spike] refused: ${message}`))
  process.exit(2)
}

// --- folders ---------------------------------------------------------------------------------------------------------

/**
 * The folder of `label` for `vendor` ('claude' or 'codex'): SPIKE_CLAUDE_PERSONAL, SPIKE_CLAUDE_WORK, SPIKE_CODEX_PERSONAL,
 * SPIKE_CODEX_WORK, else ~/.claude-spike-personal and so on. One string, as worfy keeps it (owner's decision 12):
 * absolute, no `~`, no separator at the end — the Keychain item of Claude Code is made from this string as it is.
 */
export function folderOf(vendor, label) {
  const variable = `SPIKE_${vendor.toUpperCase()}_${label.toUpperCase()}`
  const folder = process.env[variable] ?? join(homedir(), `.${vendor}-spike-${label.toLowerCase()}`)
  if (!isAbsolute(folder) || folder.includes('~') || /[\\/]$/u.test(folder)) fail(`${variable} must be absolute, without ~ and without a separator at the end`)
  return folder
}

/** The label given with --label, checked. */
export function labelArg(args) {
  const label = args.label
  if (!LABELS.includes(label)) fail(`--label must be one of ${LABELS.join(', ')}`)
  return label
}

/** The environment of a process in `folder`: ours without DROPPED_ENV, plus `extra`. */
export function envWith(extra) {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !DROPPED_ENV.test(key)) env[key] = value
  return { ...env, ...extra }
}

// --- the Agent SDK of a spike folder ---------------------------------------------------------------------------------

/**
 * The Agent SDK installed in the folder `--sdk` (spike/sdk-0.3.337, spike/sdk-0.3.339): its module, its version, the
 * Claude Code version it carries and its native binary.
 */
export async function loadSdk(args) {
  if (typeof args.sdk !== 'string') fail('--sdk <folder> is required, for example --sdk spike/sdk-0.3.337')
  const root = join(resolve(args.sdk), 'node_modules', '@anthropic-ai')
  const manifestPath = join(root, 'claude-agent-sdk', 'package.json')
  if (!existsSync(manifestPath)) fail(`no Agent SDK in ${args.sdk}: install it first (spike/README.ru.md, step 0)`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const module = await import(pathToFileURL(join(root, 'claude-agent-sdk', 'sdk.mjs')).href)
  const binaryFolder = join(root, `claude-agent-sdk-${process.platform}-${process.arch}`)
  const binary = [join(binaryFolder, 'claude.exe'), join(binaryFolder, 'claude')].find((file) => existsSync(file))
  if (binary === undefined) fail(`no Claude Code binary for ${process.platform}-${process.arch} in ${args.sdk}`)
  return { query: module.query, version: manifest.version, claudeCode: manifest.claudeCodeVersion, binary }
}

/** The head of every verdict: check, platform, versions. */
export function headOf(check, sdk) {
  const versions = sdk === undefined ? '' : ` · sdk ${sdk.version} (Claude Code ${sdk.claudeCode})`
  return `[spike] check ${check} · ${process.platform}${versions}`
}

// --- masking and output ----------------------------------------------------------------------------------------------

const known = new Map()
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/gu

/** Remembers `text` (an e-mail, an organisation, a workspace name) as something to print as `label` only. */
export function remember(text, label) {
  if (typeof text === 'string' && text.trim().length >= 3) known.set(text, label)
}

/** `text` with every remembered identity, any other e-mail and the home folder masked. */
export function say(text) {
  let out = String(text)
  for (const [secret, label] of [...known].sort((a, b) => b[0].length - a[0].length)) out = out.split(secret).join(`<${label}>`)
  out = out.replace(EMAIL, '<email>')
  const home = homedir()
  if (home.length > 1) out = out.split(home).join('~')
  return out
}

/** Prints a progress line, masked. */
export function note(text) {
  console.log(say(`  ${text}`))
}

/** Prints the verdict line, masked, appends it to VERDICTS_FILE and returns the exit code for `status`. */
export function verdict(head, status, detail) {
  const line = say(`${head}: ${status} — ${detail}`)
  console.log(line)
  appendFileSync(VERDICTS_FILE, `${new Date().toISOString()} ${line}\n`)
  return { PASS: 0, OBSERVED: 0, FAIL: 1, UNKNOWN: 3 }[status] ?? 3
}

/** A short one-line text of an error or a result, masked. */
export function brief(text, max = 160) {
  const line = say(String(text ?? '')).replace(/\s+/gu, ' ').trim()
  return line.length > max ? `${line.slice(0, max)}…` : line
}

/** Who a sign-in is, kept in memory only: a hash of the e-mail and the organisation; null without an e-mail. */
export function identityOf(email, organization) {
  if (typeof email !== 'string' || email.trim() === '') return null
  return createHash('sha256').update(`${email.trim().toLowerCase()}\n${organization ?? ''}`).digest('hex')
}

/** Waits for Enter in the Terminal after printing `prompt`. */
export function pressEnter(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((done) =>
    rl.question(say(`\n>>> ${prompt}\n>>> Press Enter when done. `), () => {
      rl.close()
      done()
    }),
  )
}

/** The value of `promise`, or `onTimeout` after `ms`. */
export function within(promise, ms, onTimeout) {
  let timer
  const timeout = new Promise((done) => {
    timer = setTimeout(() => done(onTimeout), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

// --- state between runs ----------------------------------------------------------------------------------------------

export function readState() {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'))
  } catch {
    return {}
  }
}

export function writeState(state) {
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`)
}

// --- Claude Code sessions --------------------------------------------------------------------------------------------

/** The name of the macOS Keychain item of a CLAUDE_CONFIG_DIR as scripts/e3-sandbox.sh reads it (SDK 0.3.289). */
export function keychainItemOf(folderString) {
  return `Claude Code-credentials-${createHash('sha256').update(folderString).digest('hex').slice(0, 8)}`
}

/**
 * A Claude Code process of `sdk` in `folder` with streaming input: the process stays alive between asks, as a worfy
 * Session does. `extraEnv` adds variables (CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG for check 5). No tools, model haiku,
 * one turn per ask; user settings only when `settingSources` names them (check 6).
 */
export function openSession(sdk, folder, { resume, extraEnv = {}, settingSources = [] } = {}) {
  mkdirSync(WORK_DIR, { recursive: true })
  const queue = []
  let wake
  let ended = false
  const prompt = {
    async *[Symbol.asyncIterator]() {
      while (!ended) {
        if (queue.length === 0) {
          await new Promise((done) => (wake = done))
          wake = undefined
        }
        while (queue.length > 0) yield queue.shift()
      }
    },
  }
  const stderr = []
  const q = sdk.query({
    prompt,
    options: {
      cwd: WORK_DIR,
      env: envWith({ CLAUDE_CONFIG_DIR: folder, ...extraEnv }),
      pathToClaudeCodeExecutable: sdk.binary,
      model: 'haiku',
      tools: [],
      settingSources,
      permissionMode: 'default',
      canUseTool: () => Promise.resolve({ behavior: 'deny', message: 'the spike runs no tools' }),
      stderr: (data) => stderr.push(...String(data).split('\n').filter((line) => line.trim() !== '')),
      ...(resume === undefined ? {} : { resume }),
    },
  })
  const seen = []
  const waiters = []
  let failure
  let done = false
  ;(async () => {
    try {
      for await (const message of q) {
        seen.push(message)
        for (const waiter of waiters.splice(0)) waiter()
      }
    } catch (error) {
      failure = error
    }
    done = true
    for (const waiter of waiters.splice(0)) waiter()
  })()
  const next = () => new Promise((resolve) => waiters.push(resolve))
  return {
    query: q,
    stderr,
    seen,
    /** The kinds of messages seen since `from` ("system/init", "assistant", …), for a report without content. */
    kindsSince(from) {
      return [...new Set(seen.slice(from).map((m) => (m.subtype === undefined ? m.type : `${m.type}/${m.subtype}`)))]
    },
    /**
     * Sends `text` and waits for the turn's result: { outcome: 'continued', text, sessionId } on a success,
     * { outcome: 'error', text } on a result error or a failed process, { outcome: 'hang' } after `ms` with nothing.
     */
    async ask(text, ms = 120_000) {
      const from = seen.length
      queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null })
      wake?.()
      const deadline = Date.now() + ms
      for (;;) {
        const result = seen.slice(from).find((m) => m.type === 'result')
        if (result !== undefined) {
          const ok = result.subtype === 'success' && result.is_error !== true
          const body = ok ? result.result : [result.subtype, ...(result.errors ?? []), result.result ?? ''].join(' ')
          return { outcome: ok ? 'continued' : 'error', text: body, sessionId: result.session_id, kinds: this.kindsSince(from) }
        }
        if (done) return { outcome: 'error', text: failure?.message ?? `the process ended; stderr: ${stderr.slice(-3).join(' | ')}`, kinds: this.kindsSince(from) }
        const left = deadline - Date.now()
        if (left <= 0) return { outcome: 'hang', text: `no result in ${Math.round(ms / 1000)} s`, kinds: this.kindsSince(from) }
        await within(next(), left, undefined)
      }
    },
    /** accountInfo() of this process, or { outcome: 'hang' } / { outcome: 'error' }. */
    async account(ms = 30_000) {
      try {
        const info = await within(q.accountInfo(), ms, null)
        return info === null ? { outcome: 'hang' } : { outcome: 'answered', info }
      } catch (error) {
        return { outcome: 'error', text: error?.message ?? String(error) }
      }
    },
    async close() {
      ended = true
      wake?.()
      try {
        q.close?.()
      } catch {
        // already closed
      }
      await within(new Promise((resolve) => (done ? resolve() : waiters.push(resolve))), 5_000, undefined)
    },
  }
}

/**
 * Who the folder is signed in as, asked of a process that sends no message (as worfy asks it): { signedIn, identity,
 * plan, organization: 'present' | 'absent', tokenSource, apiProvider, ms } or { error }. The e-mail and the organisation
 * are remembered under `label`, so say() masks them.
 */
export async function signInOf(sdk, folder, label, extraEnv = {}) {
  const started = Date.now()
  const session = openSession(sdk, folder, { extraEnv })
  const answer = await session.account()
  await session.close()
  if (answer.outcome !== 'answered') return { error: answer.outcome === 'hang' ? 'accountInfo() did not answer in 30 s' : brief(answer.text) }
  const info = answer.info
  if (label !== undefined) {
    remember(info.email, label)
    remember(info.organization, label)
  }
  const signedIn = info.subscriptionType !== undefined || (info.tokenSource !== undefined && info.tokenSource !== 'none')
  return {
    signedIn,
    identity: identityOf(info.email, info.organization),
    plan: info.subscriptionType ?? 'none',
    organization: info.organization ? 'present' : 'absent',
    tokenSource: info.tokenSource ?? 'none',
    apiProvider: info.apiProvider ?? 'unknown',
    ms: Date.now() - started,
  }
}

/** The label of `identity` among `byLabel` ({ Personal: id, Work: id }): a label, 'signed out' or 'another account'. */
export function labelOf(identity, byLabel) {
  if (identity === null || identity === undefined) return 'signed out'
  return Object.entries(byLabel).find(([, id]) => id === identity)?.[0] ?? 'another account'
}

/** Both folders' sign-ins; stops with a FAIL verdict unless both are signed in as two different accounts. */
export async function bothSignedIn(sdk, head) {
  const folders = Object.fromEntries(LABELS.map((label) => [label, folderOf('claude', label)]))
  const states = Object.fromEntries(await Promise.all(LABELS.map(async (label) => [label, await signInOf(sdk, folders[label], label)])))
  for (const label of LABELS) {
    const state = states[label]
    if (state.error !== undefined || !state.signedIn) {
      process.exit(verdict(head, 'FAIL', `${label} is not signed in (${state.error ?? 'no sign-in'}): sign in first (README, step 1)`))
    }
  }
  if (states.Personal.identity === states.Work.identity) process.exit(verdict(head, 'FAIL', 'Personal and Work are signed in as the same account: sign Work in again with the Work account'))
  return { folders, states, ids: { Personal: states.Personal.identity, Work: states.Work.identity } }
}

// --- child processes -------------------------------------------------------------------------------------------------

/** The Codex launcher of the repository (@openai/codex of package.json, the version worfy pins). */
export function codexLauncher() {
  const launcher = join(REPO_DIR, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
  if (!existsSync(launcher)) fail('no node_modules/@openai/codex in the repository: run pnpm install --frozen-lockfile first')
  return launcher
}

/** Runs `file args` with `env`, output captured and never printed; resolves { code, stdout, stderr }. */
export function capture(file, args, env, ms = 120_000) {
  mkdirSync(WORK_DIR, { recursive: true })
  return new Promise((done) => {
    const child = spawn(file, args, { cwd: WORK_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    const timer = setTimeout(() => child.kill(), ms)
    child.on('error', (error) => done({ code: 127, stdout, stderr: error.message }))
    child.on('close', (code) => {
      clearTimeout(timer)
      done({ code: code ?? 143, stdout, stderr })
    })
  })
}

/**
 * Where Claude Code keeps the sign-in of `folder`, without reading it: on macOS whether the Keychain item named by
 * keychainItemOf(folder) is there and its modification date (`security find-generic-password` without -g or -w prints
 * the item's attributes only, and this keeps the date alone); elsewhere whether <folder>/.credentials.json is there and
 * its modification time. { kind, item, present, stamp, code }.
 */
export async function credentialStamp(folder) {
  if (process.platform === 'darwin') {
    const item = keychainItemOf(folder)
    const run = await capture('/usr/bin/security', ['find-generic-password', '-s', item], process.env, 15_000)
    const stamp = /"mdat"<timedate>=\S*\s*"([^"]+)"/u.exec(run.stdout)?.[1] ?? null
    return { kind: 'keychain', item, present: run.code === 0, stamp, code: run.code }
  }
  const file = join(folder, '.credentials.json')
  if (!existsSync(file)) return { kind: 'file', item: '.credentials.json', present: false, stamp: null, code: 1 }
  return { kind: 'file', item: '.credentials.json', present: true, stamp: String(statSync(file).mtimeMs), code: 0 }
}

/** Runs `file args` with `env` in this Terminal, for the owner to type in it (a sign-in); resolves the exit code. */
export function interactive(file, args, env) {
  mkdirSync(WORK_DIR, { recursive: true })
  return new Promise((done) => {
    const child = spawn(file, args, { cwd: WORK_DIR, env, stdio: 'inherit' })
    child.on('error', () => done(127))
    child.on('close', (code) => done(code ?? 143))
  })
}

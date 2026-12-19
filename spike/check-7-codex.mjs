#!/usr/bin/env node
// Check 7: Codex — two CODEX_HOME folders, each with its own ChatGPT sign-in and its own sign-in to an MCP server.
//
//   SPIKE_OWNER_PRESENT=1 node spike/check-7-codex.mjs --server <name>
//
// Before it the owner has signed both folders in to ChatGPT (sign-in.mjs --vendor codex), added the same MCP server
// with OAuth to both and signed in to that server in the Personal folder only (README, check 7). The script starts one
// `codex app-server` per folder, both at once — the Codex worfy pins, the protocol worfy speaks — and asks each
// `account/read` and `mcpServerStatus/list` for that server. It also reads, in each folder's config.toml, whether the
// top level sets mcp_oauth_credentials_store = "file" (that one key only). PASS: two different ChatGPT accounts, and
// the server signed in (oAuth) in Personal and not in Work.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { LABELS, WORK_DIR, brief, codexLauncher, envWith, folderOf, headOf, identityOf, note, parseArgs, remember, requireOwner, verdict, within } from './lib.mjs'

requireOwner('check-7-codex.mjs')
const args = parseArgs()
const head = headOf(7)
const server = typeof args.server === 'string' ? args.server : undefined
const launcher = codexLauncher()

const states = Object.fromEntries(await Promise.all(LABELS.map(async (label) => [label, await ask(label, folderOf('codex', label))])))
for (const label of LABELS) {
  const s = states[label]
  note(
    s.error !== undefined
      ? `${label}: ${s.error}`
      : `${label}: sign-in ${s.type}, plan ${s.plan}, workspace ${s.workspace}; file store for MCP sign-ins: ${s.fileStore ? 'yes' : 'no'}; ${server ?? 'no server'}: ${s.auth}`,
  )
}
const ok = LABELS.every((label) => states[label].error === undefined && states[label].type === 'chatgpt')
const distinct = ok && states.Personal.identity !== null && states.Personal.identity !== states.Work.identity
const mcpSeparate = server !== undefined && states.Personal.auth === 'oAuth' && states.Work.auth === 'notLoggedIn'
const detail = `ChatGPT sign-ins: ${ok ? 'both' : 'missing'}, two different accounts: ${distinct ? 'yes' : 'no'}; MCP ${server ?? '(no --server)'}: Personal ${states.Personal.auth ?? '-'}, Work ${states.Work.auth ?? '-'}; file store: Personal ${states.Personal.fileStore ? 'yes' : 'no'}, Work ${states.Work.fileStore ? 'yes' : 'no'}`
const status = server === undefined ? 'UNKNOWN' : distinct && mcpSeparate ? 'PASS' : 'FAIL'
process.exit(verdict(head, status, detail))

/** account/read and mcpServerStatus/list of an app-server with CODEX_HOME `folder`; the e-mail stays in memory. */
async function ask(label, folder) {
  if (!existsSync(folder)) return { error: `no folder ${folder}: run prepare.mjs first` }
  const config = join(folder, 'config.toml')
  const fileStore = existsSync(config) && topLevel(readFileSync(config, 'utf8')).some((line) => /^\s*mcp_oauth_credentials_store\s*=\s*["']file["']/u.test(line))
  const rpc = appServer(folder)
  try {
    await rpc.request('initialize', { clientInfo: { name: 'worfy-spike', title: 'worfy spike', version: '0.0.0' }, capabilities: null })
    rpc.notify('initialized')
    const read = await rpc.request('account/read', { refreshToken: false })
    const account = read?.account ?? null
    remember(account?.email, label)
    remember(account?.workspaceName, label)
    let auth = '-'
    if (server !== undefined) {
      const list = await rpc.request('mcpServerStatus/list', { serverName: server, detail: 'toolsAndAuthOnly' }, 90_000)
      auth = list?.data?.find((row) => row.name === server)?.authStatus ?? 'no such server'
    }
    return {
      type: account?.type ?? 'signed out',
      plan: account?.planType ?? 'none',
      workspace: account?.workspaceName ? 'present' : 'absent',
      identity: identityOf(account?.email, account?.workspaceName),
      fileStore,
      auth,
    }
  } catch (error) {
    return { error: brief(error?.message ?? error), fileStore }
  } finally {
    rpc.close()
  }
}

/** The lines of a TOML text before its first table. */
function topLevel(text) {
  const lines = text.split(/\r?\n/u)
  const end = lines.findIndex((line) => /^\s*\[/u.test(line))
  return end === -1 ? lines : lines.slice(0, end)
}

/** A `codex app-server` with CODEX_HOME `folder`: JSON-RPC without the "jsonrpc" field, one JSON per line. */
function appServer(folder) {
  const child = spawn(process.execPath, [launcher, 'app-server'], { cwd: WORK_DIR, env: envWith({ CODEX_HOME: folder }), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  const pending = new Map()
  let nextId = 1
  let buffer = ''
  const send = (message) => child.stdin.writable && child.stdin.write(`${JSON.stringify(message)}\n`)
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    for (let at = buffer.indexOf('\n'); at !== -1; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at)
      buffer = buffer.slice(at + 1)
      let message
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message.id !== undefined && message.method !== undefined) send({ id: message.id, error: { code: -32601, message: 'the spike answers no requests' } })
      else if (message.id !== undefined && pending.has(message.id)) {
        const waiter = pending.get(message.id)
        pending.delete(message.id)
        if (message.error !== undefined) waiter.reject(new Error(`${message.error.message ?? 'error'}`))
        else waiter.resolve(message.result)
      }
    }
  })
  child.on('error', (error) => pending.forEach((waiter) => waiter.reject(error)))
  child.on('close', (code) => pending.forEach((waiter) => waiter.reject(new Error(`the app-server ended with exit ${code}`))))
  return {
    async request(method, params, ms = 30_000) {
      const id = nextId++
      const answer = new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
      send({ id, method, params })
      const timeout = Symbol('timeout')
      const result = await within(answer, ms, timeout)
      if (result === timeout) throw new Error(`${method}: no answer in ${Math.round(ms / 1000)} s`)
      return result
    },
    notify(method) {
      send({ method })
    },
    close() {
      child.stdin.end()
      child.kill()
    },
  }
}

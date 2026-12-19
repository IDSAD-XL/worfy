#!/usr/bin/env node
// Check 6: the Harness from the marketplace in the second folder.
//
//   SPIKE_OWNER_PRESENT=1 node spike/check-6-harness.mjs --sdk spike/sdk-0.3.337 [--skip-install]
//
// 1. Unless --skip-install: Claude Code of this SDK, with CLAUDE_CONFIG_DIR of Work, runs
//    `plugin marketplace add IDSAD-XL/worfy` and `plugin install worfy@worfy-harness --scope user` (the hand install of
//    docs/features/harness.md); the exit codes are printed, the output is not.
// 2. In each folder a process with the user settings (settingSources ["user"]) is asked initializationResult(): how many
//    commands and agents carry the `worfy:` prefix.
// 3. In the Work folder one turn: is the plugin `worfy` in the init message, and which hook messages came (kinds only).
// PASS: the Work folder has the worfy commands and the plugin in its init message, the turn finished, and the Personal
// folder has no worfy commands (the install did not reach it).
import process from 'node:process'
import { LABELS, bothSignedIn, brief, capture, envWith, headOf, loadSdk, note, openSession, parseArgs, requireOwner, verdict, within } from './lib.mjs'

requireOwner('check-6-harness.mjs')
const args = parseArgs()
const sdk = await loadSdk(args)
const head = headOf(6, sdk)
const { folders } = await bothSignedIn(sdk, head)

if (args['skip-install'] !== true) {
  const env = envWith({ CLAUDE_CONFIG_DIR: folders.Work })
  for (const command of [
    ['plugin', 'marketplace', 'add', 'IDSAD-XL/worfy'],
    ['plugin', 'install', 'worfy@worfy-harness', '--scope', 'user'],
  ]) {
    const run = await capture(sdk.binary, command, env, 300_000)
    const last = `${run.stdout}\n${run.stderr}`.trim().split('\n').at(-1) ?? ''
    note(`Work: claude ${command.slice(0, 3).join(' ')} … exit ${run.code}${run.code === 0 ? '' : ` (${brief(last, 120)})`}`)
  }
}

const counts = {}
for (const label of LABELS) {
  const session = openSession(sdk, folders[label], { settingSources: ['user'] })
  try {
    const init = await within(session.query.initializationResult(), 60_000, null)
    if (init === null) counts[label] = { error: 'initializationResult() did not answer in 60 s' }
    else {
      const commands = init.commands.filter((command) => command.name.startsWith('worfy:')).length
      const agents = (init.agents ?? []).filter((agent) => agent.name.startsWith('worfy:')).length
      counts[label] = { commands, agents }
    }
  } catch (error) {
    counts[label] = { error: brief(error?.message ?? error) }
  }
  await session.close()
  const c = counts[label]
  note(c.error !== undefined ? `${label}: ${c.error}` : `${label}: worfy commands ${c.commands}, worfy agents ${c.agents}`)
}

const session = openSession(sdk, folders.Work, { settingSources: ['user'] })
const turn = await session.ask('Reply with the single word OK.')
await session.close()
const initMessage = session.seen.find((m) => m.type === 'system' && m.subtype === 'init')
const plugin = initMessage?.plugins?.find((p) => p.name === 'worfy')
const hooks = session.seen.filter((m) => m.type === 'system' && /hook/u.test(String(m.subtype)))
const hookKinds = [...new Set(hooks.map((m) => `${m.subtype}${m.exit_code === undefined ? '' : `:${m.exit_code}`}${m.outcome === undefined ? '' : `:${m.outcome}`}`))]
note(`Work turn: ${turn.outcome}; plugin worfy in init: ${plugin === undefined ? 'no' : `yes ${plugin.version ?? ''}`.trim()}; hook messages: ${hookKinds.length === 0 ? 'none' : hookKinds.join(' ')}`)

const pass = (counts.Work?.commands ?? 0) > 0 && plugin !== undefined && turn.outcome === 'continued' && counts.Personal?.commands === 0
const detail = `Work: ${counts.Work?.commands ?? '-'} worfy commands, plugin in init ${plugin === undefined ? 'no' : 'yes'}, turn ${turn.outcome}; Personal: ${counts.Personal?.commands ?? '-'} worfy commands; hooks: ${hookKinds.length === 0 ? 'none' : hookKinds.join(' ')}`
process.exit(verdict(head, pass ? 'PASS' : 'FAIL', detail))

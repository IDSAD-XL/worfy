#!/usr/bin/env node
// Check 1: both sign-ins live at the same time and refresh by themselves.
//
//   SPIKE_OWNER_PRESENT=1 node spike/check-1-both-live.mjs --sdk spike/sdk-0.3.337           first pass
//   SPIKE_OWNER_PRESENT=1 node spike/check-1-both-live.mjs --sdk spike/sdk-0.3.337 --again   8 hours or more later
//
// First pass: accountInfo() of both folders, then one short turn in each, both at once. It keeps the time and the
// stamp of each sign-in's store (the Keychain item's date on macOS, .credentials.json's time elsewhere) in the state
// file. The second pass does the same again and compares: a store written in between while nobody signed in means
// Claude Code refreshed the token itself. PASS of the first pass: both answered as two accounts. PASS of the second:
// at least 8 hours later both still answered and both stores were written again.
import process from 'node:process'
import { LABELS, bothSignedIn, brief, credentialStamp, headOf, loadSdk, note, openSession, parseArgs, readState, requireOwner, verdict, writeState } from './lib.mjs'

requireOwner('check-1-both-live.mjs')
const args = parseArgs()
const sdk = await loadSdk(args)
const head = `${headOf(1, sdk)}${args.again === true ? ' (again)' : ''}`
const { folders } = await bothSignedIn(sdk, head)
note('both folders signed in as two different accounts; one turn in each, at the same time')

const turns = await Promise.all(
  LABELS.map(async (label) => {
    const session = openSession(sdk, folders[label])
    const answer = await session.ask('Reply with the single word OK.')
    await session.close()
    return [label, answer]
  }),
)
for (const [label, answer] of turns) note(`${label}: ${answer.outcome}${answer.outcome === 'continued' ? '' : ` (${brief(answer.text)})`}`)
const stamps = Object.fromEntries(await Promise.all(LABELS.map(async (label) => [label, await credentialStamp(folders[label])])))
for (const label of LABELS) note(`${label}: sign-in store ${stamps[label].kind} ${stamps[label].present ? 'present' : 'NOT FOUND'}`)
const failed = turns.filter(([, answer]) => answer.outcome !== 'continued').map(([label]) => label)
if (failed.length > 0) process.exit(verdict(head, 'FAIL', `no answer in ${failed.join(' and ')}`))

const state = readState()
const key = `check1:${sdk.version}`
if (args.again !== true) {
  state[key] = { at: Date.now(), stamps: Object.fromEntries(LABELS.map((label) => [label, stamps[label].stamp])) }
  writeState(state)
  process.exit(verdict(head, 'PASS', 'Personal and Work answered at the same time as two accounts; run again with --again in 8 hours or more'))
}
const first = state[key]
if (first === undefined) process.exit(verdict(head, 'UNKNOWN', 'no first pass of this SDK in the state file: run without --again first'))
const hours = (Date.now() - first.at) / 3_600_000
const rewritten = LABELS.filter((label) => stamps[label].stamp !== null && stamps[label].stamp !== first.stamps[label])
const detail = `${hours.toFixed(1)} h after the first pass both answered; store written again: ${rewritten.length === 0 ? 'none' : rewritten.join(', ')}`
if (hours < 8) process.exit(verdict(head, 'UNKNOWN', `${detail}; too early, run --again after 8 h`))
process.exit(verdict(head, rewritten.length === LABELS.length ? 'PASS' : 'OBSERVED', detail))

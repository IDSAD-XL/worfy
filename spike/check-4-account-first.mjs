#!/usr/bin/env node
// Check 4: accountInfo() can be asked before the first message.
//
//   SPIKE_OWNER_PRESENT=1 node spike/check-4-account-first.mjs --sdk spike/sdk-0.3.337
//
// In each folder a process that is sent no message at all is asked accountInfo() (as worfy asks it in Settings →
// Vendors) and closed. PASS: both answer within 30 s as signed in, as two different accounts. Prints, per folder, the
// plan, whether an organisation is there, the token source, the API provider and how long the answer took.
import process from 'node:process'
import { LABELS, folderOf, headOf, loadSdk, note, parseArgs, requireOwner, signInOf, verdict } from './lib.mjs'

requireOwner('check-4-account-first.mjs')
const args = parseArgs()
const sdk = await loadSdk(args)
const head = headOf(4, sdk)
const states = Object.fromEntries(await Promise.all(LABELS.map(async (label) => [label, await signInOf(sdk, folderOf('claude', label), label)])))
for (const label of LABELS) {
  const s = states[label]
  note(s.error !== undefined ? `${label}: ${s.error}` : `${label}: signed in ${s.signedIn ? 'yes' : 'no'}, plan ${s.plan}, organization ${s.organization}, token ${s.tokenSource}, provider ${s.apiProvider}, ${s.ms} ms`)
}
const answered = LABELS.filter((label) => states[label].error === undefined && states[label].signedIn)
const distinct = answered.length === 2 && states.Personal.identity !== states.Work.identity
const detail = `answered before any message: ${answered.length === 0 ? 'none' : answered.join(', ')}; two different accounts: ${distinct ? 'yes' : 'no'}; ${LABELS.map((label) => `${label} ${states[label].ms ?? '-'} ms`).join(', ')}`
process.exit(verdict(head, distinct ? 'PASS' : 'FAIL', detail))

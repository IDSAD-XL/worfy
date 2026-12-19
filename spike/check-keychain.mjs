#!/usr/bin/env node
// The Keychain formula: where Claude Code keeps the sign-in of a CLAUDE_CONFIG_DIR, checked without reading it.
//
//   SPIKE_OWNER_PRESENT=1 node spike/check-keychain.mjs --sdk spike/sdk-0.3.337
//
// macOS: for each folder string the expected item is "Claude Code-credentials-" and the first 8 hex digits of the
// SHA-256 of the string as it is written (scripts/e3-sandbox.sh, read from SDK 0.3.289). `security
// find-generic-password -s <item>` — no -g, no -w, so no secret is read and no password dialog opens — must find it
// (exit 0); the same string with a "/" at the end names another item, which must not be there (exit 44). A
// .credentials.json in the folder would mean the sign-in went to a file instead. Elsewhere (Windows): the sign-in is
// <folder>/.credentials.json; the script says whether it is there, without opening it.
// PASS: on macOS both items found and both "/" variants absent; elsewhere both files present.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { LABELS, capture, credentialStamp, folderOf, headOf, keychainItemOf, loadSdk, note, parseArgs, requireOwner, verdict } from './lib.mjs'

requireOwner('check-keychain.mjs')
const args = parseArgs()
const sdk = typeof args.sdk === 'string' ? await loadSdk(args) : undefined
const head = headOf('keychain', sdk)

let pass = true
const parts = []
for (const label of LABELS) {
  const folder = folderOf('claude', label)
  const store = await credentialStamp(folder)
  if (process.platform !== 'darwin') {
    note(`${label}: ${store.item} ${store.present ? 'present' : 'absent'}`)
    parts.push(`${label} file ${store.present ? 'present' : 'absent'}`)
    pass &&= store.present
    continue
  }
  const variant = await capture('/usr/bin/security', ['find-generic-password', '-s', keychainItemOf(`${folder}/`)], process.env, 15_000)
  const file = existsSync(join(folder, '.credentials.json'))
  note(`${label}: item ${store.item} exit ${store.code} (${store.present ? 'found' : 'not found'}); with "/" at the end exit ${variant.code}; .credentials.json in the folder: ${file ? 'yes' : 'no'}`)
  parts.push(`${label} ${store.item.slice(-8)} exit ${store.code}, "/" variant exit ${variant.code}, file ${file ? 'yes' : 'no'}`)
  pass &&= store.present && variant.code === 44
}
const formula = process.platform === 'darwin' ? 'formula "Claude Code-credentials-" + sha256(path string)[0:8]: ' : 'sign-in in <folder>/.credentials.json: '
process.exit(verdict(head, pass ? 'PASS' : 'FAIL', `${formula}${parts.join('; ')}`))

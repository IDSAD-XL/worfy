#!/usr/bin/env node
// Writes the sealed pushes that both sides are tested with: modules/worfy-link/Tests/sealed-pushes.json. src/shared/phone-push.ts
// seals them; PushTests.swift there and test/unit/phone-push.test.ts open them. Only after a change of the format:
//
//   node scripts/seal-samples.mjs
//
// The keys are made for this file and open nothing else.
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sealPush } from '../../src/shared/phone-push.ts'

const key = randomBytes(32)
const studio = { computer: '11111111-1111-4111-8111-111111111111', project: 'lantern', ask: 'session:s1:request:r1', kind: 'answer', title: 'lantern', text: 'Which plan do you want?', waits: 3, at: 1_798_700_000_000 }
const sealed = await sealPush(studio, key)

/** `sealed` with other bytes. */
function changed(change) {
  const bytes = Buffer.from(sealed, 'base64')
  return (change(bytes) ?? bytes).toString('base64')
}

const good = { key: key.toString('hex') }
const samples = [
  { ...good, name: 'a question', text: sealed, inside: studio },
  ...(await Promise.all(
    [
      { name: 'letters of every kind, quotes and a new line', inside: { ...studio, title: 'M\u00fchle \u2014 \u5317', text: '\u0416\u0434\u0451\u0442 "\u043e\u0442\u0432\u0435\u0442\u0430"\n\u{1f98a} \\ \u05e9\u05dc\u05d5\u05dd' } },
      { name: 'nothing to answer', inside: { ...studio, ask: null, kind: 'a-kind-of-a-newer-worfy', text: '', waits: 0 } },
      { name: 'a text of 300 signs', inside: { ...studio, text: 'x'.repeat(300) } },
    ].map(async ({ name, inside }) => ({ ...good, name, text: await sealPush(inside, key), inside })),
  )),
  { ...good, name: 'a changed byte', text: changed((bytes) => void (bytes[100] ^= 1)) },
  { ...good, name: 'a changed tag', text: changed((bytes) => void (bytes[bytes.length - 1] ^= 1)) },
  { ...good, name: 'a cut text', text: changed((bytes) => bytes.subarray(0, 600)) },
  { ...good, name: 'nothing but a version', text: changed((bytes) => bytes.subarray(0, 1)) },
  { ...good, name: 'an unknown version', text: changed((bytes) => void (bytes[0] = 2)) },
  // Sealed as version 2 and handed over as 1: only the bound version tells.
  { ...good, name: 'the version changed after it was sealed', text: await asVersion2() },
  { ...good, name: 'no base64', text: `${sealed.slice(0, 40)}!${sealed.slice(41)}` },
  { name: 'another key', key: randomBytes(32).toString('hex'), text: sealed },
]

async function asVersion2() {
  const nonce = randomBytes(12)
  const secret = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt'])
  const text = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: Uint8Array.of(2) }, secret, Buffer.from(JSON.stringify(studio).padEnd(1024)))
  return Buffer.concat([Uint8Array.of(1), nonce, Buffer.from(text)]).toString('base64')
}

writeFileSync(join(import.meta.dirname, '..', 'modules', 'worfy-link', 'Tests', 'sealed-pushes.json'), `${JSON.stringify({ samples }, null, 2)}\n`)

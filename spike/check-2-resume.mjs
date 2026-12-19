#!/usr/bin/env node
// Check 2: `resume` works in the account's own folder.
//
//   SPIKE_OWNER_PRESENT=1 node spike/check-2-resume.mjs --sdk spike/sdk-0.3.337
//
// In each folder, at the same time: a Session is told a random code word and closed; a new process resumes it and is
// asked for the word. PASS: both resumed Sessions name their word. Then, for the record (not part of PASS): the
// Personal Session resumed in the Work folder — refused, continued or hung.
import { randomBytes } from 'node:crypto'
import process from 'node:process'
import { LABELS, bothSignedIn, brief, headOf, loadSdk, note, openSession, parseArgs, requireOwner, verdict } from './lib.mjs'

requireOwner('check-2-resume.mjs')
const args = parseArgs()
const sdk = await loadSdk(args)
const head = headOf(2, sdk)
const { folders } = await bothSignedIn(sdk, head)

const results = await Promise.all(
  LABELS.map(async (label) => {
    const word = `w${randomBytes(3).toString('hex')}`
    const first = openSession(sdk, folders[label])
    const told = await first.ask(`Remember the code word ${word}. Reply with the single word OK.`)
    await first.close()
    if (told.outcome !== 'continued' || told.sessionId === undefined) return { label, ok: false, detail: `first turn ${told.outcome} (${brief(told.text)})` }
    const again = openSession(sdk, folders[label], { resume: told.sessionId })
    const asked = await again.ask('What is the code word? Reply with the code word only.')
    await again.close()
    const ok = asked.outcome === 'continued' && String(asked.text).includes(word)
    return { label, ok, sessionId: told.sessionId, detail: `resume ${asked.outcome}${ok ? ', word kept' : `, ${brief(asked.text, 80)}`}` }
  }),
)
for (const result of results) note(`${result.label}: ${result.detail}`)

const personal = results.find((result) => result.label === 'Personal')
if (personal?.sessionId !== undefined) {
  const cross = openSession(sdk, folders.Work, { resume: personal.sessionId })
  const answer = await cross.ask('Reply with the single word OK.', 60_000)
  await cross.close()
  note(`for the record — the Personal Session resumed in the Work folder: ${answer.outcome} (${brief(answer.text, 100)})`)
}
const failed = results.filter((result) => !result.ok).map((result) => result.label)
process.exit(verdict(head, failed.length === 0 ? 'PASS' : 'FAIL', failed.length === 0 ? 'resume in its own folder kept the conversation in Personal and in Work' : `resume failed in ${failed.join(' and ')}`))

#!/usr/bin/env node
// Checks 3 and 5 in one run: the sign-in inside a folder changes — what a running Session and a `resume` do
// (continue, fail or hang), without and with CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1. One switch serves both checks.
//
//   SPIKE_OWNER_PRESENT=1 node spike/check-3-5-login-switch.mjs --sdk spike/sdk-0.3.337
//
// 1. Two Sessions start in the Work folder and finish one turn each: A without the variable (check 3), B with
//    CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 (check 5). Both stay open.
// 2. The script waits while the owner, in a second Terminal, signs the Work folder in with the Personal account.
// 3. A and B, still running, are asked accountInfo() and a second turn; then both are closed and resumed in new
//    processes (B's again with the variable) for a third turn. Each turn: continued, error (its text, masked) or hang
//    (nothing in 120 s), and the kinds of messages that came (no content).
// 4. The script waits while the owner signs the Work folder back in with the Work account, and checks it.
// The verdicts are OBSERVED: the spike records what happens; worfy's answer to it is the owner's decisions 8 and 16.
import process from 'node:process'
import { bothSignedIn, brief, headOf, identityOf, labelOf, loadSdk, note, openSession, parseArgs, pressEnter, requireOwner, signInOf, verdict } from './lib.mjs'

requireOwner('check-3-5-login-switch.mjs')
const args = parseArgs()
const sdk = await loadSdk(args)
const heads = { A: headOf(3, sdk), B: headOf(5, sdk) }
const { folders, ids } = await bothSignedIn(sdk, `${heads.A} + 5`)
const work = folders.Work
const variants = { A: {}, B: { CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '1' } }
// The second Terminal has SPIKE_OWNER_PRESENT=1 set already (README, its first section).
const signInCommand = `node spike/sign-in.mjs --vendor claude --label Work --sdk ${args.sdk}`

const running = {}
for (const key of ['A', 'B']) {
  const session = openSession(sdk, work, { extraEnv: variants[key] })
  const first = await session.ask('Reply with the single word ONE.')
  if (first.outcome !== 'continued') process.exit(verdict(heads[key], 'FAIL', `the first turn did not finish: ${first.outcome} (${brief(first.text)})`))
  running[key] = { session, sessionId: first.sessionId }
  note(`Session ${key} (${key === 'A' ? 'no variable' : 'CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1'}) runs in the Work folder`)
}

await pressEnter(`In the SECOND Terminal run:\n>>>   ${signInCommand}\n>>> type /login and sign in with the PERSONAL account (Personal, in the Work folder), then /exit.\n>>> Keep this Terminal open: Sessions A and B are still running.`)
const now = await signInOf(sdk, work)
const nowLabel = now.error === undefined ? labelOf(now.identity, ids) : `unknown (${now.error})`
note(`the Work folder is now signed in as: ${nowLabel}`)
if (nowLabel === 'Work') {
  for (const key of ['A', 'B']) await running[key].session.close()
  process.exit(verdict(`${heads.A} + 5`, 'UNKNOWN', 'the Work folder is still signed in as Work: the switch did not happen, nothing observed'))
}

const observed = Object.fromEntries(
  await Promise.all(
    ['A', 'B'].map(async (key) => {
      const { session, sessionId } = running[key]
      const account = await session.account()
      const accountLabel = account.outcome === 'answered' ? labelOf(signedInIdentity(account.info), ids) : account.outcome
      const second = await session.ask('Reply with the single word TWO.')
      await session.close()
      const resumed = openSession(sdk, work, { resume: sessionId, extraEnv: variants[key] })
      const third = await resumed.ask('Reply with the single word THREE.')
      await resumed.close()
      return [key, { accountLabel, second, third }]
    }),
  ),
)

let exit = 0
for (const key of ['A', 'B']) {
  const { accountLabel, second, third } = observed[key]
  const part = (turn) => `${turn.outcome}${turn.outcome === 'continued' ? '' : ` "${brief(turn.text, 100)}"`} [${turn.kinds.join(' ')}]`
  const detail = `folder now ${nowLabel}; running Session: accountInfo says ${accountLabel}, next turn ${part(second)}; resume: ${part(third)}`
  exit = Math.max(exit, verdict(heads[key], 'OBSERVED', detail))
}

await pressEnter(`Put the Work folder back. In the SECOND Terminal run:\n>>>   ${signInCommand}\n>>> type /login and sign in with the WORK account, then /exit.`)
const back = await signInOf(sdk, work)
const backLabel = back.error === undefined ? labelOf(back.identity, ids) : `unknown (${back.error})`
note(backLabel === 'Work' ? 'the Work folder is signed in as Work again' : `WARNING: the Work folder is signed in as ${backLabel}; sign it in as Work before the next check`)
process.exit(exit)

/** The identity in an accountInfo() answer, null when it says nobody is signed in. */
function signedInIdentity(info) {
  const signedIn = info.subscriptionType !== undefined || (info.tokenSource !== undefined && info.tokenSource !== 'none')
  return signedIn ? identityOf(info.email, info.organization) : null
}

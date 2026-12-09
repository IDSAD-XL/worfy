// The Vendor account in the journal of an Autopilot Run (worfy-accounts ticket 06, ADR-0092 Amendment): run-started and
// each wave-started name the account the Orchestrator's Session runs under, with the fingerprint of its sign-in. Runs
// on faultRun() (autopilot-faults-setup.ts) — the real Autopilot and Orchestrators over the fake agent — with the
// Project's account given to the Orchestrators. The account is made up: an id and a hash, no e-mail.
import { describe, expect, it, vi } from 'vitest'
import { faultRun, PROJECT, until } from './autopilot-faults-setup'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const WORK = { account: 'work-0123456789', signInFingerprint: `sha256:${'a'.repeat(64)}` }

describe('the account of the Run in its journal (worfy-accounts ticket 06)', () => {
  it("run-started and wave-started name the account of the Orchestrator's Session and its fingerprint", async () => {
    // The Wave's turn is held until the Force stop: one Wave, then the stop.
    const h = faultRun({ scripts: ['autopilot-fault-held'], marks: 'claimed', processes: 'exit-at-once', account: WORK })
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.kinds(1).includes('wave-started'), 'the Wave of the Run')
    await h.autopilot.forceStop(PROJECT)

    const journal = h.journal(1)
    expect(journal[0]).toMatchObject({ kind: 'run-started', vendor: 'claude', account: WORK.account, signInFingerprint: WORK.signInFingerprint })
    expect(journal.filter((event) => event.kind === 'wave-started')).toMatchObject([{ wave: 1, account: WORK.account, signInFingerprint: WORK.signInFingerprint }])
  })

  it('a Run of an app that records no account writes none', async () => {
    const h = faultRun({ scripts: ['autopilot-fault-held'], marks: 'claimed', processes: 'exit-at-once' })
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.kinds(1).includes('wave-started'), 'the Wave of the Run')
    await h.autopilot.forceStop(PROJECT)

    const journal = h.journal(1)
    expect(journal[0]).not.toHaveProperty('account')
    expect(journal.find((event) => event.kind === 'wave-started')).not.toHaveProperty('account')
  })
})

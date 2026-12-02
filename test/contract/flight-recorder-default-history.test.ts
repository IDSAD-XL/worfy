// The Flight Recorder as the app makes it (sharedFlightRecorder of src/main/ipc/runs.ts passes no `history`): a Run on
// Codex is read through the history of the Vendor's driver. readRunTranscripts itself knows no driver (worfy-perf ticket
// 09: the worker of the transcript index bundles it), so without the service's default such a Run would have no view.
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { FlightRecorder } from '../../src/main/flight-recorder/service'
import { readRunTranscripts } from '../../src/main/flight-recorder/transcripts'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { removeTestTree } from '../remove'

const seen = vi.hoisted(() => ({ drivers: [] as string[], threads: [] as string[] }))
vi.mock('../../src/main/vendors/registry', () => ({
  vendorDriver: (vendor: string) => {
    seen.drivers.push(vendor)
    return { history: { list: () => Promise.resolve([]), read: (id: string) => (seen.threads.push(id), Promise.resolve([])) } }
  },
}))

let base: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-fr-history-')))
})
afterAll(() => removeTestTree(base))

it('reads a Run on Codex through the history of its Vendor\'s driver when none is given', async () => {
  const at = (seconds: number): string => new Date(Date.UTC(2026, 10, 1, 10, 0, seconds)).toISOString()
  const run = makeRunId(new Date(at(0)), 'c0de01')
  const head = { run, project: 'p-codex', epic: 'e' }
  const events = [
    { ...head, at: at(0), kind: 'run-started', vendor: 'codex' },
    { ...head, at: at(1), kind: 'wave-started', wave: 1, tickets: ['01'], session: 'thr_orch' },
    { ...head, at: at(51), kind: 'run-stopped', reason: 'tickets-done' },
  ]
  await mkdir(join(base, 'data', 'autopilot'), { recursive: true })
  await writeFile(join(base, 'data', 'autopilot', `${run}.jsonl`), events.map((event) => formatJournalLine(event as unknown as JournalEvent)).join(''))
  const recorder = new FlightRecorder({
    env: { WORFY_DATA_DIR: join(base, 'data'), WORFY_CLAUDE_HOME: join(base, 'home') },
    harnessHome: join(base, 'harness'),
    projectRoot: () => base,
    profile: async () => ({ name: 'worfy', mode: 'silent', finish: 'local-green', pipeline: DEFAULT_PIPELINE, account: null, accountReason: 'none', crossMachineGate: null, reason: null }),
    gh: async () => '[]',
    running: () => false,
    git: async () => ({ code: 128, stdout: '' }),
  })
  const view = await recorder.view('p-codex', run)
  expect(seen.drivers).toEqual(['codex'])
  expect(seen.threads).toEqual(['thr_orch'])
  expect(view.timeline.spans.some((span) => span.lost === 'transcript-deleted')).toBe(false)
})

it('the reader alone refuses such a Run with no history, and names the Vendor', async () => {
  const run = { epic: 'e', root: base, startedAt: '2026-11-01T10:00:00.000Z', stoppedAt: null, vendor: 'codex' as const, waves: [] }
  await expect(readRunTranscripts(run)).rejects.toThrow('The transcripts of a Run of codex are read through its history part, and none was given')
})

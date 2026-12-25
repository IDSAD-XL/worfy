// The Binding signals of the app's Limits ledger (sharedLedger of src/main/ipc/ledger.ts, worfy-perf ticket 09): the
// transcript the ledger's readers found is the one read, and none is looked up here. Every module it loads stands in.
import { expect, it, vi } from 'vitest'

const seen = vi.hoisted(() => ({
  signals: null as null | ((root: string, session: string, transcript: string | null) => Promise<unknown>),
  read: [] as string[],
  looked: [] as string[],
  codex: [] as string[],
  exclude: null as null | (() => readonly string[]),
  own: ['/data/assistant/session'],
}))

vi.mock('../../src/main/usage/service', () => ({
  LedgerService: class {
    constructor(options: { exclude: typeof seen.exclude }) {
      seen.exclude = options.exclude
    }
  },
  canvasBindings: (sources: { signals: typeof seen.signals }) => ((seen.signals = sources.signals), undefined),
}))
vi.mock('../../src/main/claude-home/registry', () => ({
  ClaudeHomeRegistry: class {
    transcriptPath(_root: unknown, session: string) {
      seen.looked.push(session)
      return Promise.resolve(`/claude/looked-up/${session}.jsonl`)
    }
    roots() {
      return Promise.resolve([])
    }
  },
}))
vi.mock('../../src/main/claude-home/binding-signals', () => ({
  BindingSignalReader: class {
    session(path: string) {
      seen.read.push(path)
      return Promise.resolve({ path })
    }
  },
}))
vi.mock('../../src/main/vendors/codex/binding', () => ({
  appCodexBindingSignals: () => ({
    session: (_root: string, session: string) => (seen.codex.push(session), Promise.resolve(session.startsWith('thr_') ? { id: session } : null)),
  }),
}))
vi.mock('../../src/main/vendors/codex/sessions-on-canvas', () => ({ appCodexSessions: () => ({}) }))
vi.mock('../../src/main/vendors/codex/history', () => ({ codexHistory: {} }))
vi.mock('../../src/main/vendors/codex/account', () => ({ codexHomeOf: () => '/none' }))
vi.mock('../../src/main/usage/transcript-index/app-index', () => ({ appTranscriptIndex: () => ({}) }))
vi.mock('../../src/main/ipc/autopilot', () => ({ sharedAutopilot: () => ({}) }))
vi.mock('../../src/main/ipc/workflow', () => ({ workflowHub: {} }))
vi.mock('../../src/main/projects/store', () => ({ projectStore: () => ({}) }))
vi.mock('../../src/main/layout/store', () => ({ layoutStore: () => ({}) }))
vi.mock('../../src/main/layout/bindings', () => ({ bindingStore: () => ({}) }))
vi.mock('../../src/main/storage/own-sessions', () => ({ ownSessionFolders: () => seen.own }))
vi.mock('../../src/main/vendors/claude/connector-check', () => ({ connectorCheckDir: () => '/data/connector-check' }))

it('are read from the transcript the ledger named; a Session with none is asked of Codex, and nothing is looked up', async () => {
  Object.assign(seen, { read: [], looked: [], codex: [] })
  const { sharedLedger } = await import('../../src/main/ipc/ledger')
  await sharedLedger()
  expect(await seen.signals!('/repo', 's-1', '/claude/named/s-1.jsonl')).toEqual({ path: '/claude/named/s-1.jsonl' })
  expect(seen.read).toEqual(['/claude/named/s-1.jsonl'])
  expect(seen.codex).toEqual([])
  expect(await seen.signals!('/repo', 'thr_1', null)).toEqual({ session: { id: 'thr_1' }, subagents: [] })
  expect(await seen.signals!('/repo', 's-2', null)).toBeNull()
  expect(seen.read).toHaveLength(1)
  expect(seen.looked).toEqual([])
})

// worfy-polish ticket 371: behind a symlink the folder of the Assistant's Sessions gets its second name once it is made.
it("the ledger leaves the Assistant's own Sessions out, by the folders there are at each question", async () => {
  const { sharedLedger } = await import('../../src/main/ipc/ledger')
  await sharedLedger()
  seen.own = ['/data/assistant/session']
  expect(seen.exclude!()).toEqual(['/data/assistant/session', '/data/connector-check'])
  seen.own = ['/data/assistant/session', '/real/assistant/session']
  expect(seen.exclude!()).toEqual(['/data/assistant/session', '/real/assistant/session', '/data/connector-check'])
})

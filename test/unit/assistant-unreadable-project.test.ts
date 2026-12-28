// One Project whose assistant-items.json cannot be read (worfy-polish ticket 519): the Assistant still wakes for the others,
// says so once in the log, and forgets nothing it kept of that Project. The attention core, the decision to wake and its file
// are the app's own over a temporary data folder; the read of the one file fails here, for a mode of the file does not
// refuse it on Windows. No Claude Code starts.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import type { AttentionEvent } from '../../src/shared/assistant/attention'

const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-unreadable-'))
vi.stubEnv('WORFY_DATA_DIR', temp)
const seam = vi.hoisted(() => ({ core: null as unknown, projects: [] as { id: string; name: string; path: string }[] }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPreferredSystemLanguages: () => ['en'], on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
}))
vi.mock('../../src/main/assistant/core/app', async (original) => ({ ...(await original<object>()), appAttentionCore: () => seam.core }))
vi.mock('../../src/main/projects/store', async (original) => ({ ...(await original<object>()), projectStore: () => ({ list: () => seam.projects, dataDir: (id: string) => join(temp, id) }) }))

const { AttentionCore } = await import('../../src/main/assistant/core/attention-core')
const { attentionFileStore, attentionPaths } = await import('../../src/main/assistant/core/store')
const { startAssistantWake } = await import('../../src/main/assistant/wake/app')
const { removeTestTree } = await import('../remove')
afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(temp)
})

const stopped = (projectId: string, id: string): AttentionEvent => ({ source: 'autopilot', id, revision: '1', projectId, subject: { kind: 'run', id, label: 'r' }, kind: 'run-stopped', text: 'stopped' })
const delivered = (): Record<string, number> => (JSON.parse(readFileSync(join(temp, 'assistant', 'wake.json'), 'utf8')) as { delivered: Record<string, number> }).delivered

it('the others wake the Assistant, the log says so once, and its own marks stay for when it can be read', async () => {
  seam.projects = ['good', 'bad'].map((id) => ({ id, name: id, path: join(temp, id) }))
  const store = attentionFileStore(attentionPaths((id) => join(temp, id), temp))
  let refused = false
  const core = () =>
    new AttentionCore({
      now: () => Date.now(),
      store: {
        read: (scope) => {
          if (refused && scope === 'bad') throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
          return store.read(scope)
        },
        write: (scope, file) => store.write(scope, file),
      },
      projects: () => seam.projects.map((each) => each.id),
    })
  /** worfy starts anew: the core reads the files again. */
  const start = () => {
    seam.core = core()
    const woke: string[][] = []
    const loop = startAssistantWake((wake, ended) => {
      woke.push(wake.items.map((item) => item.subject.id))
      ended({ answered: true })
    }, { on: () => undefined } as never)!
    return { core: seam.core as InstanceType<typeof AttentionCore>, woke, loop }
  }

  const first = start()
  const known = first.core.ingest(stopped('bad', 'known'))!
  await vi.waitFor(() => expect(first.woke).toEqual([['known']]))
  first.loop.stop()

  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  refused = true
  const second = start()
  for (const id of ['r1', 'r2']) {
    second.core.ingest(stopped('good', id))
    await vi.waitFor(() => expect(second.woke.flat()).toContain(id))
  }
  expect(second.woke).toEqual([['r1'], ['r2']])
  expect(delivered()).toHaveProperty([known.id], 1)
  expect(warned.mock.calls.map(([message]) => String(message))).toEqual([expect.stringContaining('the items of bad could not be read')])
  // Readable again: what it was told of wakes it no more, what is new does.
  refused = false
  second.core.ingest(stopped('bad', 'new'))
  await vi.waitFor(() => expect(second.woke).toEqual([['r1'], ['r2'], ['new']]))
  second.loop.stop()
  warned.mockRestore()
})

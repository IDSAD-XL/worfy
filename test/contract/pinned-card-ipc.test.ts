// The Pinned Card through its channel (worfy-results ticket 09; ADR-0120, points 6 and 7; Amendment of ADR-0005 from
// 2026-12-04): src/main/ipc/pinned-card.ts registered through registerIpc (the wrapper the app uses) over a mocked
// `electron`, over a data folder of the test's own. The pinned Card lives in the Project's data folder, survives a restart
// of main, and nothing is written into the Project's repository. Pin and Unpin over the Link are refused with the reason,
// at any access; reading is answered. The panel's side is test/unit/project-panel-pinned.test.tsx.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { PIN_ON_OWN_MACHINE } from '../../src/shared/ipc/pinned-card'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir(), isPackaged: false, getAppPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

const PROJECT = 'alpha-0000000a'
const LINKED = 'link:machine-b/1'
const refused = { ok: false, error: `pinnedCard.set failed: ${PIN_ON_OWN_MACHINE}` }

let scratch: string
let repo: string
let localOnly: Set<string>

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-pinned-')))
  repo = join(scratch, 'repos', 'alpha')
  mkdirSync(join(repo, '.scratch'), { recursive: true })
  writeFileSync(join(repo, 'README.md'), '# alpha\n')
  localOnly = new Set()
})

afterEach(() => {
  removeTestTree(scratch)
})

const dataDirOf = (projectId: string): string => join(scratch, 'data', 'projects', projectId)

/** The handlers as the app registers them; a new call is a restart of main. A number is a window, a string a Link client. */
async function startMain(): Promise<(channel: string, sender: number | string, input: unknown) => Promise<IpcResult<unknown>>> {
  vi.resetModules()
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const module = await import('../../src/main/ipc/pinned-card')
  const handlers = new Map<string, Listener>()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    { modules: { './pinned-card.ts': () => Promise.resolve(module.pinnedCardHandlers(dataDirOf, () => localOnly)) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) },
  )
  return async (channel, sender, input) => {
    const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
    if (!listener) throw new Error(`no handler for ${channel}`)
    return (await listener({ senderFrame: { url: APP_URL }, sender: { id: sender } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
  }
}

/** Every file under `dir` with its size and modification time. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name)
      const stat = statSync(path)
      out[relative(dir, path)] = `${stat.size}:${stat.mtimeMs}`
      if (stat.isDirectory()) walk(path)
    }
  }
  walk(dir)
  return out
}

const state = (cardId: string | null) => ({ ok: true, value: { projectId: PROJECT, cardId } })

describe('the Pinned Card in main', () => {
  it('lives in the Project’s data folder through a restart of main; nothing is written into the repository', async () => {
    const before = snapshot(repo)
    const call = await startMain()
    expect(await call('pinnedCard.get', 1, { projectId: PROJECT })).toEqual(state(null))
    expect(await call('pinnedCard.set', 1, { projectId: PROJECT, cardId: 'c1' })).toEqual(state('c1'))
    // A second Pin replaces the first: one Card per Project.
    expect(await call('pinnedCard.set', 1, { projectId: PROJECT, cardId: 'c2' })).toEqual(state('c2'))
    expect(JSON.parse(readFileSync(join(dataDirOf(PROJECT), 'pinned-card.json'), 'utf8'))).toEqual({ cardId: 'c2' })

    const restarted = await startMain()
    expect(await restarted('pinnedCard.get', 1, { projectId: PROJECT })).toEqual(state('c2'))
    expect(await restarted('pinnedCard.set', 1, { projectId: PROJECT, cardId: null })).toEqual(state(null))
    expect(await restarted('pinnedCard.get', 1, { projectId: PROJECT })).toEqual(state(null))
    expect(snapshot(repo)).toEqual(before)
  })

  it('refuses Pin and Unpin to a call over the Link, with the reason, and writes nothing; reading is answered', async () => {
    const call = await startMain()
    await call('pinnedCard.set', 1, { projectId: PROJECT, cardId: 'c1' })
    const file = join(dataDirOf(PROJECT), 'pinned-card.json')
    const written = readFileSync(file, 'utf8')
    expect(await call('pinnedCard.set', LINKED, { projectId: PROJECT, cardId: 'c2' })).toEqual(refused)
    expect(await call('pinnedCard.set', LINKED, { projectId: PROJECT, cardId: null })).toEqual(refused)
    expect(readFileSync(file, 'utf8')).toBe(written)
    expect(await call('pinnedCard.get', LINKED, { projectId: PROJECT })).toEqual(state('c1'))
  })

  it('a Project kept on this Machine only does not exist for a Linked machine', async () => {
    const call = await startMain()
    localOnly.add(PROJECT)
    expect(await call('pinnedCard.get', LINKED, { projectId: PROJECT })).toEqual({ ok: false, error: `pinnedCard.get failed: No Project with id ${PROJECT}` })
    expect(await call('pinnedCard.get', 1, { projectId: PROJECT })).toEqual(state(null))
  })

  it('a Card id that is not one is refused before anything is written', async () => {
    const call = await startMain()
    const result = await call('pinnedCard.set', 1, { projectId: PROJECT, cardId: '../escape' })
    expect(result.ok).toBe(false)
    expect(readdirSync(scratch)).toEqual(['repos'])
  })
})

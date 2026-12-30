// Main's side of insights-notice.test.tsx (worfy-insights ticket 05): the real Insights over a folder of its own and the real
// handlers of the `insights` domain, for several windows. The types of the web tests do not follow main's code, so the test
// imports this file by a name that is no literal.
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { Cleaner } from '../../src/main/insights/clean'
import { writeReport } from '../../src/main/insights/outbox'
import { Insights } from '../../src/main/insights/service'
import { insightsHandlers } from '../../src/main/ipc/insights'
import { registerIpc } from '../../src/main/ipc/index'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { InsightsState } from '../../src/shared/ipc/insights'
import type { Answer, OutboxReport } from '../../src/shared/insights/schema'
import { removeTestTree } from '../remove'

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

export async function insightsNoticeMain({ available = true } = {}) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-notice-')))
  const heard = new Set<(state: InsightsState) => void>()
  const setting = { on: true }
  let insights: Insights | null = null
  /** What the server answers to a Report. */
  let diagnosis: Answer['diagnosis'] = 'off'
  /** worfy starts, again too. */
  const start = (): void => {
    insights?.stop()
    const made: Insights = new Insights({
      folder,
      address: new URL('http://127.0.0.1:1/'),
      version: '0.4.0',
      platform: 'darwin',
      build: '1',
      isOn: () => setting.on,
      setOn: (on) => void (setting.on = on),
      cleaner: () => Promise.resolve(new Cleaner({ folders: [], names: { project: [], branch: [], user: [], machine: [] }, ownWords: [] }, '/app')),
      withoutConnectors: (report) => report,
      count: () => () => undefined,
      changed: () => heard.forEach((listener) => listener(made.state())),
      buildNumber: 1,
      fixedChanged: () => undefined,
      fetch: () => Promise.resolve(Response.json({ groups: [], diagnosis })),
    })
    insights = made
    made.start()
  }
  if (available) start()

  const listeners = new Map<string, Listener>()
  await registerIpc({ handle: (name, listener) => void listeners.set(name, listener) }, {
    modules: { insights: () => Promise.resolve(insightsHandlers(() => insights)) },
    isTrustedSender: () => true,
  })

  return {
    start,
    window: (id: number) => {
      const gone = { closed: false }
      let reload = (): void => undefined
      const sender = {
        id,
        send: () => undefined,
        isDestroyed: () => gone.closed,
        once: () => undefined,
        on: (event: string, listener: () => void) => {
          if (event === 'did-navigate') reload = listener
        },
      }
      return {
        invoke: (channel: string, input: unknown): Promise<IpcResult<unknown>> | undefined =>
          listeners.get(IPC_CHANNEL_PREFIX + channel)?.({ sender, senderFrame: { url: 'app://worfy/index.html' } } as unknown as IpcMainInvokeEvent, input) as Promise<IpcResult<unknown>> | undefined,
        follow: (listener: (state: InsightsState) => void) => void heard.add(listener),
        close: () => (gone.closed = true),
        reload: () => reload(),
      }
    },
    /** The groups the person was told of. */
    told: (): string[] => (existsSync(join(folder, 'notice.json')) ? (JSON.parse(readFileSync(join(folder, 'notice.json'), 'utf8')) as { groups: string[] }).groups : []),
    /** As an earlier worfy left it, which knew only `groups`. */
    toldOf: (groups: string[]) => writeFileSync(join(folder, 'notice.json'), JSON.stringify({ v: 1, groups })),
    setOn: (on: boolean) => insights?.turn(on),
    /** A Report goes, and the server answers it so. */
    answered: async (by: Answer['diagnosis']) => {
      diagnosis = by
      writeFileSync(join(folder, 'install.json'), JSON.stringify({ id: crypto.randomUUID(), token: 'a'.repeat(64) }))
      const app: OutboxReport['app'] = { build: 1, version: '0.4.0', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: [] }
      const code = { code: 0, tests: 0, docs: 0 }
      writeReport(join(folder, 'outbox'), { v: 1, id: crypto.randomUUID(), day: '2027-02-14', app, errors: [], unlabelled: 0, usage: {}, code: { added: code, deleted: code, branches: 0, tickets: 0 } }, Date.now())
      await insights?.send()
    },
    /** The folder takes no new file, as on a full disk. */
    full: (is: boolean) => chmodSync(folder, is ? 0o500 : 0o700),
    stop: () => {
      insights?.stop()
      if (existsSync(folder)) chmodSync(folder, 0o700)
      removeTestTree(folder)
    },
  }
}

// Main's side of insights-fixed.test.tsx (worfy-insights ticket 11): the real count of the errors, the real Insights over a
// folder of its own, the real handlers of the `insights` domain for several windows, and the Worker of ticket 04 over the
// stand-in for its database, asked in this process: no request leaves it. The types of the web tests do not follow main's
// code, so the test imports this file by a name that is no literal.
import { timingSafeEqual } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, mkdirSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import worker from '../../insights-server/src/index'
import { LocalD1 } from '../../insights-server/test/d1'
import { Cleaner } from '../../src/main/insights/clean'
import { Collector } from '../../src/main/insights/collect'
import { outboxFiles, writePrivate } from '../../src/main/insights/outbox'
import { Insights } from '../../src/main/insights/service'
import { insightsHandlers } from '../../src/main/ipc/insights'
import { registerIpc } from '../../src/main/ipc/index'
import { NOTICE_GROUPS } from '../../src/shared/insights/notice'
import type { OutboxReport } from '../../src/shared/insights/schema'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { InsightsState } from '../../src/shared/ipc/insights'
import { removeTestTree } from '../remove'

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown
interface Heard {
  state: (state: InsightsState) => void
  fixed: () => void
}
interface Seen {
  count: number
  shown: number | null
}

const NOBODY = { folders: [], names: { project: [], branch: [], user: [], machine: [] }, ownWords: [] }

export async function insightsFixedMain() {
  Object.assign(crypto.subtle, { timingSafeEqual: (a: Uint8Array, b: Uint8Array) => timingSafeEqual(a, b) })
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-fixed-')))
  const folder = join(root, 'insights')
  const db = new LocalD1()
  const heard = new Set<Heard>()
  const setting = { on: true }
  const server = { online: true }
  let insights: Insights | null = null
  let collector: Collector | null = null

  writePrivate(folder, 'notice.json', z.object({ v: z.literal(1), groups: z.array(z.string()) }), { v: 1, groups: [...NOTICE_GROUPS] })

  /** worfy starts in `build`, again too. */
  const start = (build: number): void => {
    insights?.stop()
    const app: OutboxReport['app'] = { build, version: '0.4.0+71e3506', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: [] }
    const made: Insights = new Insights({
      folder,
      address: new URL('https://insights.example.com'),
      version: app.version,
      platform: app.platform,
      build: String(build),
      buildNumber: build,
      isOn: () => setting.on,
      setOn: (on) => void (setting.on = on),
      cleaner: () => Promise.resolve(new Cleaner(NOBODY, '/app')),
      withoutConnectors: (report) => report,
      count: () => {
        const counting = new Collector({ folder, diagnostics: root, processGone: join(root, 'process-gone.jsonl'), appFolder: '/app', app: () => app, names: () => Promise.resolve(NOBODY), namesNow: () => NOBODY })
        counting.look()
        collector = counting
        return (drop) => (drop ? counting.drop() : counting.stop())
      },
      changed: () => heard.forEach(({ state }) => state(made.state())),
      fixedChanged: () => heard.forEach(({ fixed }) => fixed()),
      fetch: (address, init) => (server.online ? worker.fetch(new Request(address, { method: 'POST', body: init!.body!, headers: init!.headers! }), { DB: db }) : Promise.reject(new Error('no network'))),
    })
    insights = made
    made.update()
  }

  const listeners = new Map<string, Listener>()
  await registerIpc({ handle: (name, listener) => void listeners.set(name, listener) }, {
    modules: { insights: () => Promise.resolve(insightsHandlers(() => insights)) },
    isTrustedSender: () => true,
  })
  const file = join(folder, 'fixed.json')
  const cases = (): Seen[] => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { errors: Seen[] }).errors : [])

  return {
    start,
    server,
    /** An error of worfy's comes `times` in the running build, as its log has it. */
    error: (text: string, times: number, build: number) => {
      for (let time = 0; time < times; time += 1) collector!.take({ at: Date.now(), build: String(build), level: 'error', label: 'autopilot', text: `[autopilot] ${text}` })
    },
    look: () => collector!.look(),
    waiting: () => outboxFiles(join(folder, 'outbox')).length,
    cases,
    send: () => insights!.send(),
    /** A person closes the issue of the error `text` at the server. */
    fix: (text: string, fixedIn: number, tellUsers: string) => {
      const { fingerprint } = db.sqlite.prepare('SELECT fingerprint FROM groups WHERE template = ?').get(text) as { fingerprint: string }
      const { number } = db.sqlite.prepare('SELECT count(*) + 1 AS number FROM issues').get() as { number: number }
      db.sqlite.prepare("INSERT INTO issues (fingerprint, number, created, fixed_in, tell_users, fixed_day) VALUES (?, ?, '2027-01-01', ?, ?, '2027-02-15')").run(fingerprint, number, fixedIn, tellUsers)
    },
    turn: (on: boolean) => insights!.turn(on),
    kept: () => existsSync(file),
    /** The disk takes no new fixed.json: a folder stands in its place. */
    busy: (is: boolean) => {
      if (is) {
        renameSync(file, `${file}.away`)
        mkdirSync(file)
      } else {
        rmdirSync(file)
        renameSync(`${file}.away`, file)
      }
    },
    window: (id: number) => {
      /** `left`: its page is gone, so it says nothing more; `closed`: the window is gone too. */
      const own = { left: false, closed: false }
      let reload = (): void => undefined
      const sender = {
        id,
        send: () => undefined,
        isDestroyed: () => own.closed,
        once: () => undefined,
        on: (event: string, listener: () => void) => {
          if (event === 'did-navigate') reload = listener
        },
      }
      return {
        invoke: (channel: string, input: unknown): Promise<IpcResult<unknown>> | undefined =>
          own.left ? new Promise(() => undefined) : (listeners.get(IPC_CHANNEL_PREFIX + channel)?.({ sender, senderFrame: { url: 'app://worfy/index.html' } } as unknown as IpcMainInvokeEvent, input) as Promise<IpcResult<unknown>> | undefined),
        follow: (listener: Heard) => void heard.add(listener),
        close: () => void Object.assign(own, { left: true, closed: true }),
        reload: () => {
          own.left = true
          reload()
        },
      }
    },
    stop: () => {
      insights?.stop()
      removeTestTree(root)
    },
  }
}

// Main's side of insights-window.test.tsx (worfy-insights ticket 03): the real IPC wrapper and the real count of the use of
// the Features over a folder of its own. The handlers are stand-ins: one for every channel of the contract, which answers
// what `answers` has for it and refuses otherwise. The types of the web tests do not follow main's code, so the test
// imports this file by a name that is no literal.
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { Collector } from '../../src/main/insights/collect'
import { countUsesInto } from '../../src/main/insights/usage/count'
import { registerIpc, type HandlerModule } from '../../src/main/ipc/index'
import { createLinkIpc, LinkPeer } from '../../src/main/link/ipc-adapter'
import { IPC_CHANNEL_PREFIX, type InvokeChannel, type IpcResult } from '../../src/shared/ipc/channels'
import { removeTestTree } from '../remove'

const contract = import.meta.glob<Record<string, unknown>>('../../src/shared/ipc/*.ts')
const isInvoke = (value: unknown): value is InvokeChannel => typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'invoke'

export async function insightsMain(answers: Readonly<Record<string, unknown>>) {
  /** The channels that were called, and the Features that were counted. */
  const called: string[] = []
  const used: string[] = []
  const files = await Promise.all(Object.values(contract).map((load) => load()))
  const channels = [...new Map(files.flatMap((file) => Object.values(file).filter(isInvoke)).map((channel) => [channel.name, channel])).values()]
  const handlers = channels.map((channel) => ({
    channel,
    handle: () => {
      called.push(channel.name)
      if (!(channel.name in answers)) throw new Error('not in this test')
      return answers[channel.name]
    },
  }))
  const modules = { all: () => Promise.resolve(handlers as unknown as HandlerModule) }

  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-window-')))
  const none = { folders: [], names: { project: [], branch: [], user: [], machine: [] }, ownWords: [] }
  const collector = new Collector({
    folder,
    diagnostics: folder,
    processGone: join(folder, 'process-gone.jsonl'),
    appFolder: '/app',
    app: () => ({ build: 1, version: '0.4.0', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: [] }),
    names: () => Promise.resolve(none),
    namesNow: () => none,
  })
  collector.look()
  countUsesInto({
    use: (feature, once) => {
      used.push(feature)
      collector.use(feature, once)
    },
  })

  type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown
  const listeners = new Map<string, Listener>()
  await registerIpc({ handle: (name, listener) => void listeners.set(name, listener) }, { modules, isTrustedSender: () => true })
  const adapter = await createLinkIpc({ modules, isLinked: (id) => id === 'attic' })
  const peer = new LinkPeer({ machineId: 'attic', describe: () => 'attic', push: () => undefined, local: () => ({ id: 'studio', name: 'Studio', protocol: 1, build: 'x' }), warn: () => undefined })
  peer.setAccess('all')

  return {
    called,
    used,
    /** A call of a window of this Machine. */
    invoke: (channel: string, input: unknown) => Promise.resolve(listeners.get(IPC_CHANNEL_PREFIX + channel)!({ senderFrame: { url: 'app://worfy/index.html' } } as unknown as IpcMainInvokeEvent, input)) as Promise<IpcResult<unknown>>,
    /** A call of a Linked machine, through the adapter of the link. */
    linked: (channel: string, input: unknown) => adapter.call(peer, channel, input, 'Studio'),
    /** The use as it is on disk once worfy quits. */
    usage: (): object[] => {
      collector.stop()
      return (JSON.parse(readFileSync(join(folder, 'day.json'), 'utf8')) as { days: { usage: object }[] }).days.map((day) => day.usage)
    },
    close: () => {
      countUsesInto(null)
      collector.stop()
      removeTestTree(folder)
    },
  }
}

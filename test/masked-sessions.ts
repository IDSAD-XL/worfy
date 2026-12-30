// The live Sessions of a registry with the app's own Masking, for a test of what a Linked machine gets of them
// (worfy-polish ticket 290): each has a real SessionMasker, all over one MaskingStore in a folder of the test. And the
// calls of a window and of a Linked machine to a handler module, through registerIpc as the app registers it.
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import type { MaskedSessions } from '../src/main/agent/client-events'
import { SessionMasker } from '../src/main/agent/session/masking'
import { registerIpc, type HandlerModule } from '../src/main/ipc/index'
import { MaskingStore, maskingFile } from '../src/main/masking/store'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../src/shared/ipc/channels'
import type { MaskingSettings } from '../src/shared/masking/engine'

/** Made-up, put together at run time, so no file of the repository holds a key-shaped string. */
export const TOKEN = ['ghp', 'R8kT'.repeat(9)].join('_')
/** A word no detector finds: hidden by hand in a Session's table alone. */
export const BY_HAND = 'Nightjar'
/** A password known by the first line of its table alone. */
export const PASSWORD = 'hunter2-Zq81'
export const TABLE = `password,id\n${PASSWORD},1`

export interface MaskedStandIn {
  sessions: MaskedSessions
  store: MaskingStore
  /** The settings of every Project; `byCwd` names one's own. */
  settings: MaskingSettings
  byCwd: Map<string, MaskingSettings>
  /** Adds a live Session in `cwd` whose person hid BY_HAND. */
  add(id: string, cwd: string): void
}

export function maskedSessions(root: string): MaskedStandIn {
  const store = new MaskingStore(maskingFile(join(root, 'data')))
  const live = new Map<string, { cwd: string; masker: SessionMasker }>()
  const session = (id: string) => {
    const found = live.get(id)
    return found === undefined ? undefined : { id, cwd: found.cwd, inputMasking: () => ({ masker: found.masker, id }) }
  }
  const stand: MaskedStandIn = {
    store,
    settings: { level: 'secrets' },
    byCwd: new Map(),
    sessions: {
      get: session,
      find: session,
      vendorOf: () => 'claude',
      masking: { settings: (cwd: string) => stand.byCwd.get(cwd) ?? stand.settings, store, copiesDir: join(root, 'masked') },
    } as unknown as MaskedSessions,
    add: (id, cwd) => {
      const masker = new SessionMasker(stand.sessions.masking!, 'claude', cwd, undefined)
      masker.maskPiece(BY_HAND, id)
      live.set(id, { cwd, masker })
    },
  }
  return stand
}

/** The real values `heard` holds, a piece of TOKEN too. */
export const leaks = (heard: unknown): string[] => [TOKEN, TOKEN.slice(0, 12), BY_HAND, PASSWORD].filter((value) => JSON.stringify(heard).includes(value))

export interface Calls {
  /** A call of a window of this Machine; its value, or a throw with the error answered. */
  here(channel: string, input: unknown): Promise<unknown>
  /** The same call of a Linked machine. */
  there(channel: string, input: unknown): Promise<unknown>
  /** The events of `channel` each heard. */
  heardHere(channel: string): unknown[]
  heardThere(channel: string): unknown[]
  /** The Linked machine goes: its connection breaks off, or its access is turned off. */
  goneThere(): void
}

export async function callsOf(module: HandlerModule): Promise<Calls> {
  const listeners = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  await registerIpc({ handle: (channel, listener) => void listeners.set(channel, listener) }, { modules: { './own.ts': async () => module }, isTrustedSender: () => true })
  const client = (id: number | string) => {
    const heard: { channel: string; payload: unknown }[] = []
    const gone: (() => void)[] = []
    const sender = { id, isDestroyed: () => false, once: (_event: string, listener: () => void) => void gone.push(listener), send: (channel: string, payload: unknown) => void heard.push({ channel, payload }) }
    return {
      gone: () => gone.splice(0).forEach((each) => each()),
      heard: (channel: string) => heard.flatMap((each) => (each.channel === IPC_CHANNEL_PREFIX + channel ? [each.payload] : [])),
      call: async (channel: string, input: unknown): Promise<unknown> => {
        const answer = (await listeners.get(IPC_CHANNEL_PREFIX + channel)!({ senderFrame: { url: 'app://worfy/index.html' }, sender } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
        if (!answer.ok) throw new Error(answer.error)
        return answer.value
      },
    }
  }
  const [window, linked] = [client(1), client('link:alpha/1')]
  return { here: window.call, there: linked.call, heardHere: window.heard, heardThere: linked.heard, goneThere: linked.gone }
}

// The functions of worfy for the chat of the Assistant (worfy-polish ticket 557): the same handlers the windows use,
// registered by registerIpc on an IpcMainLike of this chat, as the link does for a Linked machine
// (src/main/link/ipc-adapter.ts). So a call passes the same check of its input, gets the same refusals, and a channel added
// tomorrow is there tomorrow.
//
// Trust. registerIpc accepts a call by the URL of its frame; a call of the chat carries ASSISTANT_FRAME_URL, which only
// this adapter trusts. No page can send it here: the adapter is not Electron's ipcMain, and nothing but the tools of the
// chat and the person's Accept reaches it.
//
// Who calls. A client of its own for one call (client.ts); a Terminal belongs to the client that opened it and ends with it,
// so OF_THE_WINDOW are called as an open window, which keeps it. What a function answers later, by an event (ANSWERS_LATER),
// is waited for: the chat hears no events. Those of a Linked machine it does not hear either, so such a function is refused
// there, in words.
//
// Another Machine. With `machine` the call goes over the link (src/main/link/remote-calls.ts), as from a window that shows
// a Project there: only `project` channels, by the access the Linked machine gives this one, which it checks itself.
import type { IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { IPC_CHANNEL_PREFIX, type EventName, type InvokeChannel, type IpcResult } from '../../../shared/ipc/channels'
import type { Client } from '../../clients'
import { registerIpc, type IpcMainLike, type ModuleLoader } from '../../ipc/index'
import { callClient, NEEDS_WINDOW } from './client'
import { effectOf, MARKED_WRITE_READS } from './effects'

export const ASSISTANT_FRAME_URL = 'worfy-assistant://chat'

/** A Linked machine a call may go to. */
export interface CallMachine {
  id: string
  name: string
  online: boolean
  /** Whether it lets this Machine work with its Projects, and only look at them. */
  sharing: 'yes' | 'no' | 'unknown'
  readOnly: boolean
}

export interface ChatFunctionsDeps {
  /** The webContents of an open window of worfy, for a handler that asks something there; null when none is open. */
  window(): object | null
  machines(): readonly CallMachine[]
  /** Adds a client that hears the events every client hears, until it is destroyed (src/main/broadcast.ts). */
  listen(client: Client): void
  /** Calls a channel on a Linked machine. */
  callOn(machine: string, channel: string, input: unknown): Promise<IpcResult<unknown>>
  /** The handler modules; every one of worfy by default. */
  modules?: Record<string, ModuleLoader>
}

/** Functions whose caller keeps what they open: a shell lives as long as the client that opened it. */
export const OF_THE_WINDOW: ReadonlySet<string> = new Set(['terminal.open', 'vendors.openSignInTerminal'])

/** Functions that answer at once that they were asked, and bring their answer by an event with the same `id`. */
const ANSWERS_LATER: Readonly<Record<string, EventName>> = { 'agent.sideQuestion': 'agent.sideAnswer' }
/** How long such an answer is waited for: a side question is one short turn. */
export const ANSWER_WITHIN_MS = 5 * 60_000

type Listener = Parameters<IpcMainLike['handle']>[1]

/** A call that cannot go, in words for the model. */
export class CallRefused extends Error {}

export class ChatFunctions implements IpcMainLike {
  private readonly listeners = new Map<string, { listener: Listener; definition: InvokeChannel }>()
  private registered: Promise<unknown> | null = null

  constructor(private readonly deps: ChatFunctionsDeps) {}

  handle(_channel: string, listener: Listener, definition: InvokeChannel): void {
    this.listeners.set(definition.name, { listener, definition })
  }

  /** The handlers are registered at the first use: they load most of main. */
  private ready(): Promise<unknown> {
    this.registered ??= registerIpc(this, { ...(this.deps.modules === undefined ? {} : { modules: this.deps.modules }), isTrustedSender: (url) => url === ASSISTANT_FRAME_URL }).catch((error: unknown) => {
      this.registered = null
      this.listeners.clear()
      throw error
    })
    return this.registered
  }

  async channels(): Promise<InvokeChannel[]> {
    await this.ready()
    return [...this.listeners.values()].map(({ definition }) => definition)
  }

  async definition(name: string): Promise<InvokeChannel | undefined> {
    await this.ready()
    return this.listeners.get(name)?.definition
  }

  /** The Linked machine named by its id or its name; null for this Machine. Refused, with the names there are, for another. */
  machine(named: string | undefined): CallMachine | null {
    if (named === undefined || named.trim() === '') return null
    const machines = this.deps.machines()
    const found = machines.find(({ id }) => id === named) ?? machines.find(({ name }) => name.toLowerCase() === named.trim().toLowerCase())
    if (found !== undefined) return found
    throw new CallRefused(`No Linked machine «${named}». ${machines.length === 0 ? 'No Machine is linked.' : `Linked: ${machines.map(({ name }) => name).join(', ')}.`} Leave machine out for this one.`)
  }

  /** Refuses a call that cannot go to `machine`, before anything is asked of the person: by where the function works and by the access there. */
  allowed(definition: InvokeChannel, machine: CallMachine | null): void {
    if (machine === null) return
    if (definition.access !== 'project') throw new CallRefused(`${definition.name} works on this Machine only, not on ${machine.name}.`)
    if (Object.hasOwn(ANSWERS_LATER, definition.name)) throw new CallRefused(`${definition.name} answers later, and an answer from ${machine.name} does not come back to this chat: ask the user to do it in the window that shows the Session there.`)
    if (!machine.online) throw new CallRefused(`${machine.name} is offline.`)
    if (machine.sharing === 'no') throw new CallRefused(`${machine.name} does not let this Machine work with its Projects: its access is off.`)
    // By the mark, as that Machine decides: some functions with the mark `write` only read.
    if (machine.readOnly && (effectOf(definition) === 'changes' || MARKED_WRITE_READS.has(definition.name))) throw new CallRefused(`${machine.name} lets this Machine only view its Projects: its access is read-only, and ${definition.name} needs Full access.`)
  }

  /** Runs `name` with `input`, as the window does, and answers as a window gets it. Never throws. */
  async run(name: string, input: unknown, machine: string | null = null): Promise<IpcResult<unknown>> {
    await this.ready()
    const entry = this.listeners.get(name)
    if (entry === undefined) return { ok: false, error: `worfy has no function ${name}` }
    if (machine !== null) return this.deps.callOn(machine, name, input)
    const call = async (sender: object): Promise<IpcResult<unknown>> => (await entry.listener({ senderFrame: { url: ASSISTANT_FRAME_URL }, sender } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
    if (OF_THE_WINDOW.has(name)) {
      const window = this.deps.window()
      return window === null ? { ok: false, error: NEEDS_WINDOW } : call(window)
    }
    const later = ANSWERS_LATER[name]
    const heard = later === undefined ? null : this.hear(later, input)
    const { client, end } = callClient(() => this.deps.window())
    try {
      const result = await call(client)
      if (heard === null || !result.ok || isRefused(result.value)) return result
      return { ok: true, value: { ...(result.value as object), ...(await heard.answer) } }
    } finally {
      heard?.end()
      end()
    }
  }

  /** Listens for the event `name` that carries the `id` of `input`; heard from before the call on, so none is missed. */
  private hear(name: EventName, input: unknown): { answer: Promise<object>; end(): void } {
    const id = (input as { id?: unknown } | null | undefined)?.id
    let answered: (payload: object) => void = () => undefined
    const answer = new Promise<object>((resolve) => (answered = resolve))
    const { client, end } = callClient(() => null, (channel, payload) => {
      if (channel === IPC_CHANNEL_PREFIX + name && (payload as { id?: unknown }).id === id) answered(payload as object)
    })
    this.deps.listen(client)
    const timer = setTimeout(() => answered({ error: 'no answer came within 5 minutes' }), ANSWER_WITHIN_MS)
    return {
      answer,
      end: () => {
        clearTimeout(timer)
        end()
      },
    }
  }
}

const isRefused = (value: unknown): boolean => typeof value === 'object' && value !== null && 'refused' in value && typeof value.refused === 'string'

/** What the model wrote for an object: the object, or its JSON text. Any other value as it is; its own check says what is wrong. */
export function textAsJson(given: unknown): unknown {
  if (typeof given !== 'string' || !/^\s*[[{]/u.test(given)) return given
  try {
    return JSON.parse(given)
  } catch {
    return given
  }
}

/**
 * The input of a call as the model may write it: a JSON text for an object, and `{}` or nothing for a function that takes
 * no input. Answers the input to run and what the handler will read of it; refused in the words of the window's own check.
 */
export async function readInput(definition: InvokeChannel, given: unknown): Promise<{ input: unknown; parsed: unknown }> {
  let input = textAsJson(given)
  let parsed = await definition.input.safeParseAsync(input)
  if (!parsed.success && isEmpty(input)) {
    const none = await definition.input.safeParseAsync(undefined)
    if (none.success) {
      parsed = none
      input = undefined
    }
  }
  if (!parsed.success) throw new CallRefused(`${definition.name}: invalid input\n${z.prettifyError(parsed.error)}`)
  return { input, parsed: parsed.data }
}

const isEmpty = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)

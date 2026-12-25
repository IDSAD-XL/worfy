// The `ticketPath` IPC domain (src/shared/ipc/ticket-path.ts, src/main/ipc/ticket-path.ts; worfy-ticket-path ticket 03):
// the path of a Ticket from the app's one reader of Tickets' lives (src/main/flight-recorder/ticket-path-reader.ts). Every
// channel is `project` and `read`, so a window on a Linked machine gets a path the same way a window of this Machine
// does, also with read-only access; with access off it gets neither the calls nor `ticketPath.changed`, and the Projects
// it held open are no longer polled for it. The handlers run over the link adapter as the app registers them
// (createLinkIpc), and as it registers them for its windows (registerIpc), on a reader stand-in: what the reader reads is
// ticket-path-reader.test.ts's.
import { afterEach, describe, expect, it } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { ClientId } from '../../src/main/clients'
import type { TicketPathListener, TicketPathReader, TicketPathState, TicketRef } from '../../src/main/flight-recorder/ticket-path-reader'
import { handlerModules, registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { severalRepos, ticketPathHandlers } from '../../src/main/ipc/ticket-path'
import { accessOffRefusal, createLinkIpc, LinkPeer } from '../../src/main/link/ipc-adapter'
import { accessOf, IPC_CHANNEL_PREFIX, useOf } from '../../src/shared/ipc/channels'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { ticketPathChanged, ticketPathClose, ticketPathGet, ticketPathOpen, ticketPathStateSchema } from '../../src/shared/ipc/ticket-path'
import { ticketPath } from '../../src/shared/flight-recorder/ticket-path'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'

const MACHINE = 'Studio'
const PROJECT = 'demo-0a1b2c3d'
const REF: TicketRef = { epic: 'ep', num: 3, state: 'done', branch: null, statusAt: '2026-12-01T11:00Z' }

const PATH = ticketPath({
  ticket: 'ep/03',
  events: [
    { ticket: 'ep/03', at: '2026-12-01T09:00:00Z', source: 'git', event: 'status', state: 'claimed' },
    { ticket: 'ep/03', at: '2026-12-01T09:10:00Z', source: 'github', event: 'pr-opened', pr: 7, sha: 'a'.repeat(40) },
    { ticket: 'ep/03', at: '2026-12-01T09:40:00Z', source: 'github', event: 'mark', mark: 'review', verdict: 'failure', sha: null, gate: 'REJECTED' },
    { ticket: 'ep/03', at: '2026-12-01T11:00:00Z', source: 'git', event: 'status', state: 'done' },
  ],
  pipeline: DEFAULT_PIPELINE,
  now: '2026-12-01T12:00:00Z',
})
const READ: TicketPathState = { state: 'read', path: PATH, at: 5, problems: ['GitHub did not answer: offline'] }

/** A reader that answers «reading» first, keeps who watches which Project, and tells its listener when asked. */
function stubReader() {
  const calls: string[] = []
  const watching = new Map<string, number>()
  const listeners = new Set<TicketPathListener>()
  const reader: Pick<TicketPathReader, 'lookup' | 'get' | 'watch' | 'subscribe'> = {
    lookup: async (projectId, epic, num) => {
      calls.push(`lookup ${projectId} ${epic}/${num}`)
      return epic === REF.epic && num === REF.num ? REF : null
    },
    get: (projectId, ref, options) => {
      calls.push(`get ${projectId} ${ref.epic}/${ref.num}${options?.retry === true ? ' retry' : ''}`)
      return { state: 'reading' }
    },
    watch: (projectId) => {
      calls.push(`watch ${projectId}`)
      watching.set(projectId, (watching.get(projectId) ?? 0) + 1)
      return () => {
        calls.push(`unwatch ${projectId}`)
        watching.set(projectId, (watching.get(projectId) ?? 0) - 1)
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
  return { reader, calls, watching, read: (projectId: string) => listeners.forEach((listener) => listener(projectId, 'ep/03', READ)) }
}

const peers: LinkPeer[] = []
afterEach(() => {
  for (const peer of peers.splice(0)) peer.close()
})

/** `service`: what gives the handlers their reader, the stub's at once by default. */
async function linked(level: AccessLevel, service?: Parameters<typeof ticketPathHandlers>[0]) {
  const stub = stubReader()
  const adapter = await createLinkIpc({ modules: { './ticket-path.ts': async () => ticketPathHandlers(service ?? (async () => stub.reader)) }, isLinked: () => true })
  const got: [string, unknown][] = []
  const peer = new LinkPeer({ machineId: 'mac', describe: () => 'mac', push: (channel, payload) => got.push([channel, payload]), local: () => ({ id: 'here', name: MACHINE, protocol: 1, build: 'test' }), warn: () => undefined })
  peer.setAccess(level)
  peers.push(peer)
  return { stub, adapter, peer, got, call: (channel: string, input: unknown) => adapter.call(peer, channel, input, MACHINE) }
}

describe('the ticketPath channels', () => {
  it('are `project` and `read`, and the handler module is found by the IPC index', () => {
    for (const channel of [ticketPathGet, ticketPathOpen, ticketPathClose, ticketPathChanged]) {
      expect(accessOf(channel.name), channel.name).toBe('project')
      expect(useOf(channel.name), channel.name).toBe('read')
    }
    expect(Object.keys(handlerModules)).toContain('./ticket-path.ts')
  })

  it('a Linked machine with read-only access opens a Project, asks a path, gets «reading», then the path as ticketPath.changed, and closes', async () => {
    const machine = await linked('read')
    expect(machine.adapter.channels().sort()).toEqual(['ticketPath.close', 'ticketPath.get', 'ticketPath.open'])
    expect(await machine.call('ticketPath.open', { projectId: PROJECT })).toEqual({ ok: true, value: { watching: true } })
    expect(machine.stub.watching.get(PROJECT)).toBe(1)
    expect(await machine.call('ticketPath.get', { projectId: PROJECT, epic: 'ep', num: 3 })).toEqual({ ok: true, value: { state: 'reading' } })

    machine.stub.read(PROJECT)
    const changed = machine.got.filter(([name]) => name === 'ticketPath.changed').map(([, payload]) => payload as { projectId: string; ticket: string; state: TicketPathState })
    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({ projectId: PROJECT, ticket: 'ep/03', state: { state: 'read', problems: ['GitHub did not answer: offline'] } })
    expect(ticketPathStateSchema.parse(changed[0]!.state)).toEqual({ ...READ, path: { ...PATH, journal: null } })
    // A path of another Project is not sent to a client that did not open it.
    machine.stub.read('other-project')
    expect(machine.got.filter(([name]) => name === 'ticketPath.changed')).toHaveLength(1)

    expect(await machine.call('ticketPath.close', { projectId: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    expect(await machine.call('ticketPath.close', { projectId: PROJECT })).toEqual({ ok: true, value: { closed: false } })
    expect(machine.stub.watching.get(PROJECT)).toBe(0)
    expect(machine.stub.calls).toEqual([`watch ${PROJECT}`, `lookup ${PROJECT} ep/3`, `get ${PROJECT} ep/3`, `unwatch ${PROJECT}`])
  })

  // worfy-polish 469: Retry is a read, so read-only access is enough.
  it('Retry from a Linked machine with read-only access reaches the reader as one, and whether a source may answer later comes with the path', async () => {
    const machine = await linked('read')
    expect(await machine.call('ticketPath.get', { projectId: PROJECT, epic: 'ep', num: 3, retry: true })).toEqual({ ok: true, value: { state: 'reading' } })
    expect(machine.stub.calls.at(-1)).toBe(`get ${PROJECT} ep/3 retry`)
    expect(ticketPathStateSchema.parse({ ...READ, path: { ...PATH, journal: null }, retry: 'later' })).toMatchObject({ retry: 'later' })
  })

  it('a Ticket the workflow model does not hold is a failed read that names it', async () => {
    const machine = await linked('read')
    const answer = await machine.call('ticketPath.get', { projectId: PROJECT, epic: 'ep', num: 9 })
    expect(answer).toMatchObject({ ok: true, value: { state: 'failed', reason: 'no Ticket ep/09 in the workflow of the Project' } })
  })

  it('opening the same Project twice from one client watches it once', async () => {
    const machine = await linked('read')
    await machine.call('ticketPath.open', { projectId: PROJECT })
    await machine.call('ticketPath.open', { projectId: PROJECT })
    expect(machine.stub.watching.get(PROJECT)).toBe(1)
  })

  it('a close that comes while the reader is still being made ends the open before it; an open after them watches (worfy-polish ticket 438)', async () => {
    const { reader, watching, calls } = stubReader()
    let made: () => void = () => undefined
    const making = new Promise<typeof reader>((resolve) => {
      made = () => resolve(reader)
    })
    const machine = await linked('read', () => making)
    const opening = machine.call('ticketPath.open', { projectId: PROJECT })
    const closing = machine.call('ticketPath.close', { projectId: PROJECT })
    // Both handlers wait for the reader.
    await new Promise((resolve) => setImmediate(resolve))
    expect(calls).toEqual([])
    made()
    expect(await opening).toEqual({ ok: true, value: { watching: true } })
    expect(await closing).toEqual({ ok: true, value: { closed: true } })
    expect(watching.get(PROJECT)).toBe(0)

    expect(await machine.call('ticketPath.open', { projectId: PROJECT })).toEqual({ ok: true, value: { watching: true } })
    expect(watching.get(PROJECT)).toBe(1)
  })

  it('with access off a Linked machine gets no call through, and the Projects it held open are no longer watched for it', async () => {
    const off = await linked('off')
    for (const [channel, input] of [
      ['ticketPath.open', { projectId: PROJECT }],
      ['ticketPath.get', { projectId: PROJECT, epic: 'ep', num: 3 }],
      ['ticketPath.close', { projectId: PROJECT }],
    ] as const) {
      expect(await off.call(channel, input), channel).toEqual({ ok: false, error: accessOffRefusal(MACHINE) })
    }
    expect(off.stub.calls).toEqual([])

    const on = await linked('read')
    await on.call('ticketPath.open', { projectId: PROJECT })
    expect(on.stub.watching.get(PROJECT)).toBe(1)
    on.peer.setAccess('off')
    await new Promise((resolve) => setImmediate(resolve))
    expect(on.stub.watching.get(PROJECT)).toBe(0)
    on.stub.read(PROJECT)
    expect(on.got.filter(([name]) => name === 'ticketPath.changed')).toEqual([])
  })

  it('carries every cause of a return the path model has, the unknown one from Stage spans too', () => {
    const back = { at: 1, from: 'ci', fromLabel: 'CI', to: 'implementing', toLabel: 'Implementing', label: 'unknown', approx: true }
    for (const cause of [{ kind: 'unknown' }, { kind: 'new-commit' }, { kind: 'mark', mark: 'check/windows' }] as const) {
      const state = { ...READ, path: { ...PATH, returns: [{ ...back, cause }], journal: null } }
      expect(ticketPathStateSchema.parse(state)).toEqual(state)
    }
  })

  it('refuses an Epic name that is not one, before the reader is asked', async () => {
    const machine = await linked('read')
    const answer = await machine.call('ticketPath.get', { projectId: PROJECT, epic: '../../etc', num: 3 })
    expect(answer.ok).toBe(false)
    expect(machine.stub.calls).toEqual([])
  })
})

describe('the ticketPath channels of a window', () => {
  const APP_URL = 'app://worfy/index.html'

  it('a window of this Machine gets the same answers as a Linked machine', async () => {
    const stub = stubReader()
    const listeners = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => listeners.set(channel, listener) }
    await registerIpc(ipc, { modules: { './ticket-path.ts': () => Promise.resolve(ticketPathHandlers(async () => stub.reader)) }, isTrustedSender: (url) => url === APP_URL })
    const sent: [string, unknown][] = []
    const sender = { id: 'window-1' as ClientId, send: (channel: string, payload: unknown) => sent.push([channel, payload]), isDestroyed: () => false, once: () => undefined }
    const call = (channel: string, input: unknown) => listeners.get(IPC_CHANNEL_PREFIX + channel)!({ senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent, input)
    expect(await call('ticketPath.open', { projectId: PROJECT })).toEqual({ ok: true, value: { watching: true } })
    expect(await call('ticketPath.get', { projectId: PROJECT, epic: 'ep', num: 3 })).toEqual({ ok: true, value: { state: 'reading' } })
    stub.read(PROJECT)
    expect(sent.map(([channel]) => channel)).toEqual([IPC_CHANNEL_PREFIX + 'ticketPath.changed'])
  })
})

describe('severalRepos: which Project roots the app reader runs no gh and no git in', () => {
  const repo = (name: string) => ({ name, path: `/work/space/${name}` })

  it('a Project of one repository, or one the Harness named none for, is read as before; two or more are several', () => {
    expect(severalRepos({ repos: [] })).toBe(false)
    expect(severalRepos({ repos: [repo('app')] })).toBe(false)
    expect(severalRepos({ repos: [repo('app'), repo('api')] })).toBe(true)
  })
})

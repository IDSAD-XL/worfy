// The wait of the start of the app for its Linked machines (src/main/link/first-connection.ts, worfy-polish ticket 287)
// over a stand-in of the link: at once with no Linked machine, until each is connected, and never past the limit.
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { linkedMachinesMet, type MeetingLink, type MeetingService } from '../../src/main/link/first-connection'
import { LinkedMachineStore } from '../../src/main/link/store'
import { removeTestTree } from '../remove'

const LIMIT = 5000

class Service extends EventEmitter implements MeetingService {
  constructor(readonly machines: { connected: boolean }[]) {
    super()
  }
  linkedComputers(): readonly { connected: boolean }[] {
    return this.machines
  }
  connect(at: number): void {
    this.machines[at]!.connected = true
    this.emit('connected')
  }
}

/** A link that has not started; `starts` announces it, with a service or failed. */
function link(anyLinked = true) {
  const listeners = new Set<() => void>()
  let service: Service | undefined
  let failed = false
  const meeting: MeetingLink = {
    service: () => service,
    failed: () => failed,
    onStart: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    anyLinked: () => anyLinked,
  }
  const starts = (made: Service | null): void => {
    if (made === null) failed = true
    else service = made
    for (const listener of [...listeners]) listener()
  }
  return { meeting, starts, listeners }
}

/** Whether the wait has settled, asked after its microtasks. */
function followed(wait: Promise<void>) {
  let met = false
  void wait.then(() => (met = true))
  return async (): Promise<boolean> => {
    await vi.advanceTimersByTimeAsync(0)
    return met
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('linkedMachinesMet', () => {
  it('with no Linked machine waits for nothing, the start of the link included', async () => {
    const { meeting, listeners } = link(false)
    expect(await followed(linkedMachinesMet(LIMIT, meeting))()).toBe(true)
    expect(listeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits for the start of the link and for every Linked machine, then leaves no timer and no listener', async () => {
    const { meeting, starts, listeners } = link()
    const met = followed(linkedMachinesMet(LIMIT, meeting))
    expect(await met()).toBe(false)
    const service = new Service([{ connected: false }, { connected: false }])
    starts(service)
    service.connect(0)
    expect(await met()).toBe(false)
    service.connect(1)
    expect(await met()).toBe(true)
    expect([vi.getTimerCount(), listeners.size, service.listenerCount('connected'), service.listenerCount('unlinked')]).toEqual([0, 0, 0, 0])
  })

  it('a Machine that stays away holds it for the limit, no longer', async () => {
    const { meeting, starts } = link()
    const met = followed(linkedMachinesMet(LIMIT, meeting))
    starts(new Service([{ connected: false }]))
    await vi.advanceTimersByTimeAsync(LIMIT - 1)
    expect(await met()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await met()).toBe(true)
  })

  it('a link that cannot start, and Machines connected already, end it at once', async () => {
    const broken = link()
    const met = followed(linkedMachinesMet(LIMIT, broken.meeting))
    broken.starts(null)
    expect(await met()).toBe(true)

    const up = link()
    up.starts(new Service([{ connected: true }]))
    expect(await followed(linkedMachinesMet(LIMIT, up.meeting))()).toBe(true)
  })

  it('reads the Linked machines of the app from its data folder: an empty one has none, and a phone is not waited for', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'worfy-first-connection-'))
    const machine = (id: string, platform?: 'ios' | 'windows') => ({
      id,
      name: `machine ${id[0]}`,
      address: '192.0.2.7',
      port: 9,
      fingerprint: Array.from({ length: 32 }, () => 'AB').join(':'),
      incomingTokenHash: 'a'.repeat(64),
      outgoingTokenKey: `outgoing:${id}`,
      linkedAt: '2026-10-08T10:00:00.000Z',
      ...(platform === undefined ? {} : { platform }),
    })
    const [PHONE, PC] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    try {
      vi.stubEnv('WORFY_DATA_DIR', dataDir)
      expect(await followed(linkedMachinesMet(LIMIT))()).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      const store = new LinkedMachineStore(join(dataDir, 'link'))
      store.put(machine(PHONE, 'ios'))
      expect(await followed(linkedMachinesMet(LIMIT))()).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      // A computer is, also one of a build that named no platform.
      store.put(machine(PC))
      expect(await followed(linkedMachinesMet(LIMIT))()).toBe(false)
      await vi.advanceTimersByTimeAsync(LIMIT)
    } finally {
      removeTestTree(dataDir)
    }
  })
})

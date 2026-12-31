// What a Linked machine gets of the Limits (worfy-mobile ticket 21; ADR-0066, Amendment 2026-12-31): the Vendor of an
// account, its number and its windows — no label, no id, nothing this build does not name. A window of this Machine gets
// the labels as before. The handler runs over a real LimitsByAccount in a temporary folder; the accounts are made up.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LimitsByAccount, type LimitsAccount } from '../../src/main/agent/limits'
import { registerIpc } from '../../src/main/ipc/index'
import { limitsHandlers, type LimitsViews } from '../../src/main/ipc/limits'
import { limitSections, type LimitsView, type LimitWindow } from '../../src/shared/agent/limits'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { removeTestTree } from '../remove'

const NOW = Date.UTC(2026, 9, 5, 5, 0)
const RESET = 1791184200

const HOME: LimitsAccount = { id: 'claude-first', vendor: 'claude', label: 'Home label' }
const WORK: LimitsAccount = { id: 'work0000example', vendor: 'claude', label: 'Work label' }
const CLIENT: LimitsAccount = { id: 'client00example', vendor: 'claude', label: 'Client label' }
const CODEX: LimitsAccount = { id: 'codex-first', vendor: 'codex', label: null }
const CODEX_TEAM: LimitsAccount = { id: 'team0000example', vendor: 'codex', label: 'Team label' }

let scratch: string
let accounts: LimitsAccount[]
let limits: LimitsByAccount

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-limits-linked-')))
  mkdirSync(join(scratch, 'data'))
  accounts = [HOME, WORK, CODEX, CODEX_TEAM]
  limits = new LimitsByAccount({ dataDir: join(scratch, 'data'), now: () => NOW, watch: null, accounts: () => accounts })
})

afterEach(() => {
  limits.stop()
  removeTestTree(scratch)
})

interface FakeClient {
  id: number | string
  sent: { channel: string; payload: LimitsView }[]
  send(channel: string, payload: LimitsView): void
  isDestroyed(): boolean
  once(): void
}

/** A client of main: a window by a number, the connection of a Linked machine by `link:…`, the Assistant's chat by `assistant:…`. */
const client = (id: number | string): FakeClient => ({
  id,
  sent: [],
  send(channel, payload) {
    this.sent.push({ channel, payload })
  },
  isDestroyed: () => false,
  once: () => undefined,
})

/** `limits.open` as `from` calls it; the view, or a failure of the test. */
async function opener(source: LimitsViews = limits): Promise<(from: FakeClient) => Promise<LimitsView>> {
  let listener: ((event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) | undefined
  await registerIpc(
    { handle: (channel, each) => void (channel === `${IPC_CHANNEL_PREFIX}limits.open` && (listener = each)) },
    { modules: { './limits.ts': async () => limitsHandlers(() => source) }, isTrustedSender: () => true },
  )
  return async (from) => {
    const result = (await listener?.({ senderFrame: { url: 'worfy-link://m' }, sender: from } as unknown as IpcMainInvokeEvent, undefined)) as IpcResult<LimitsView>
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
}

const week = (utilization: number) => ({ window: 'seven_day', state: { utilization, resetsAt: RESET, status: 'allowed', receivedAt: NOW, source: 'usage' } })
const codexWindow = (usedPercent: number): LimitWindow => ({ vendor: 'codex', id: 'secondary', label: 'weekly', usedPercent, windowMinutes: 10_080, resetsAt: RESET, state: 'ok', receivedAt: NOW, source: 'read' })
const numbers = (view: LimitsView): string[] => (view.accounts ?? []).map(({ vendor, account, label }) => `${vendor} ${account} ${label}`)

describe('the Limits a Linked machine gets', () => {
  it('names an account by its number among those of its Vendor, on limits.open and limits.changed; a window and the chat of the Assistant keep the labels', async () => {
    limits.of(WORK.id).record([week(0.4)])
    limits.of(CODEX_TEAM.id).setWindows('codex', [codexWindow(12)])
    const open = await opener()
    const phone = client('link:phone/1')
    const window = client(1)
    const chat = client('assistant:1')

    const view = await open(phone)
    expect(numbers(view)).toEqual(['claude 1 1', 'claude 2 2', 'codex 1 1', 'codex 2 2'])
    expect(view.accounts?.[1]?.claude).toEqual({ windows: { seven_day: week(0.4).state } })
    expect(view.accounts?.[2]?.windows).toBeNull()
    expect(view.accounts?.[3]?.windows).toEqual([codexWindow(12)])
    expect(limitSections(view, NOW)?.map((section) => section.name)).toEqual(['Claude Code · 1', 'Claude Code · 2', 'Codex · 1', 'Codex · 2'])

    const own = ['claude claude-first Home label', 'claude work0000example Work label', 'codex codex-first Default', 'codex team0000example Team label']
    expect(numbers(await open(window))).toEqual(own)
    expect(numbers(await open(chat))).toEqual(own)

    limits.of(WORK.id).record([week(0.5)])
    expect(phone.sent.map(({ channel }) => channel)).toEqual([`${IPC_CHANNEL_PREFIX}limits.changed`])
    expect(numbers(phone.sent[0]!.payload)).toEqual(numbers(view))
    expect(phone.sent[0]!.payload.accounts?.[1]?.claude?.windows.seven_day?.utilization).toBe(0.5)
    expect(numbers(window.sent[0]!.payload)).toEqual(own)
    expect(JSON.stringify([view, phone.sent])).not.toMatch(/label"?:"?[A-Z]|example|first|Default/)
  })

  it('keeps the number of an account after another one goes, for every Linked machine, and gives a new account a new one', async () => {
    accounts = [HOME, WORK, CLIENT]
    const open = await opener()
    expect(numbers(await open(client('link:phone/1')))).toEqual(['claude 1 1', 'claude 2 2', 'claude 3 3'])
    accounts = [HOME, CLIENT]
    expect(numbers(await open(client('link:phone/2')))).toEqual(['claude 1 1', 'claude 3 3'])
    expect(numbers(await open(client('link:laptop/3')))).toEqual(['claude 1 1', 'claude 3 3'])
    // One account left draws no rows; the numbers wait for the next second one.
    accounts = [HOME]
    expect((await open(client('link:phone/4'))).accounts).toBeUndefined()
    accounts = [HOME, { ...WORK, id: 'another0example' }]
    expect(numbers(await open(client('link:phone/5')))).toEqual(['claude 1 1', 'claude 4 4'])
  })

  it('sends only the fields it names: what a later build adds to a window or an account stays here', async () => {
    const extra = { email: 'me@example.com', plan: 'Example plan' }
    const state = { windows: { seven_day: { ...week(0.4).state, replacedResets: [RESET + 1], roomToldAt: NOW, liftedUntil: NOW, ...extra } }, absent: { five_hour: NOW }, ...extra }
    const windows = [{ ...codexWindow(12), provider: 'example-provider', ...extra }]
    const view = {
      claude: state,
      vendors: { codex: windows },
      accounts: [
        { account: WORK.id, vendor: 'claude', label: 'Work label', claude: state, ...extra },
        { account: CODEX_TEAM.id, vendor: 'codex', label: 'Team label', windows, ...extra },
      ],
      ...extra,
    }
    const open = await opener({ view: () => view, subscribe: () => () => undefined, subscribeWindows: () => () => undefined })
    const claude = { windows: { seven_day: week(0.4).state }, absent: { five_hour: NOW } }
    expect(await open(client('link:phone/1'))).toEqual({
      claude,
      vendors: { codex: [codexWindow(12)] },
      accounts: [
        { account: '1', vendor: 'claude', label: '1', claude },
        { account: '1', vendor: 'codex', label: '1', windows: [codexWindow(12)] },
      ],
    })
  })
})

// The Card API bridge (ticket 26): the postMessage protocol of src/shared/cards/bridge.ts, the
// renderer's side that accepts a message only from its Card's own frame and origin
// (src/renderer/canvas/card-bridge.ts), the `cardApi` IPC channels (src/shared/ipc/card-api.ts), a
// Card's own data in the Project's data folder (src/main/cards/data.ts), `session.ask` behind the
// user's confirmation (src/main/cards/ask.ts) on Sessions of the fake agent, the read-only workflow
// snapshot, and the window.worfy script the worfy-card:// protocol puts into every Card
// (src/card-runtime/worfy-card.ts, src/main/cards/protocol.ts).
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installWorfyCard, type CardRuntimeHost, type WorfyCardApi } from '../../src/card-runtime/worfy-card'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, type QueryFactory } from '../../src/main/agent/session'
import { askMessage, CardAsk, lastEditorOf, type AskQuestion, type CardAskDeps } from '../../src/main/cards/ask'
import { CARD_DATA_DIR, CardDataStore } from '../../src/main/cards/data'
import { CARD_RUNTIME_SCRIPT, createCardHandler, injectCardRuntime } from '../../src/main/cards/protocol'
import { LayoutStore } from '../../src/main/layout/store'
import { canvasForSession, type CanvasDeps } from '../../src/main/mcp/canvas-server'
import { enrichSnapshot, parseEpicStatus } from '../../src/main/workflow/reader'
import { createCardBridge, type BridgeMessage, type CardBridgeBackend, type CardFrame } from '../../src/renderer/canvas/card-bridge'
import {
  ASK_TEXT_LIMIT,
  cardDataSchema,
  CARD_DATA_LIMIT_BYTES,
  jsonByteLength,
  CARD_DATA_LIMIT_LEVELS,
  CARD_OPS,
  CARD_TEXT_LIMIT,
  cardOriginOf,
  linkedCardUrl,
  machineLabel,
  parseCardRequest,
  workflowSnapshot,
  workflowSnapshotSchema,
  type WorkflowSnapshot,
} from '../../src/shared/cards/bridge'
import * as cardApi from '../../src/shared/ipc/card-api'
import type { ChecksSnapshot } from '../../src/shared/ipc/checks'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'

// protocol.ts registers the scheme with Electron; here only its pure parts and the handler run.
vi.mock('electron', () => ({ protocol: {} }))

const PROJECT = 'demo-0a1b2c3d'
const ORIGIN = 'worfy-card://c1.0a1b2c3d'
const OTHER_ORIGIN = 'worfy-card://c2.0a1b2c3d'
/** The machine label of a Linked machine: its id without dashes. */
const M = '3f2504e04f8941d39a0c0305e82c3301'

let scratch: string

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-card-bridge-')))
})

afterEach(() => {
  removeTestTree(scratch)
})

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A frame's window that records what it is sent. */
function frameWindow() {
  const posted: { message: unknown; targetOrigin: string }[] = []
  return { posted, postMessage: (message: unknown, targetOrigin: string) => void posted.push({ message, targetOrigin }) }
}

/** A string of JSON whose compact form is exactly `bytes` long. */
const jsonOfBytes = (bytes: number): string => 'x'.repeat(bytes - 2)

const SNAPSHOT: WorkflowSnapshot = { epics: [{ epic: 'e', title: 'E' }], tickets: [], error: null }

/** A bridge over two Card frames and a backend that records its calls. */
function setup(backendOver: Partial<CardBridgeBackend> = {}) {
  const c1 = frameWindow()
  const c2 = frameWindow()
  const frames: CardFrame[] = [
    { cardId: 'c1', origin: ORIGIN, window: c1 },
    { cardId: 'c2', origin: OTHER_ORIGIN, window: c2 },
  ]
  const calls: unknown[][] = []
  const backend: CardBridgeBackend = {
    dataGet: (cardId) => {
      calls.push(['dataGet', cardId])
      return Promise.resolve({ saved: cardId })
    },
    dataSet: (cardId, value) => {
      calls.push(['dataSet', cardId, value])
      return Promise.resolve({ changed: true })
    },
    ask: (cardId, text) => {
      calls.push(['ask', cardId, text])
      return Promise.resolve({ sent: true })
    },
    workflow: () => {
      calls.push(['workflow'])
      return Promise.resolve(SNAPSHOT)
    },
    ...backendOver,
  }
  const bridge = createCardBridge({ frames: () => frames, backend, textTimeoutMs: 50 })
  const fromC1 = (data: unknown): BridgeMessage => ({ source: c1, origin: ORIGIN, data })
  /** What c1 was answered, by request id: an invalid request is answered at once, a valid one after the backend. */
  const answers = () =>
    c1.posted.map((each) => each.message as { requestId: string }).sort((a, b) => a.requestId.localeCompare(b.requestId))
  return { c1, c2, frames, calls, bridge, fromC1, answers }
}

const request = (op: string, args?: unknown, requestId = 'r1') => ({ type: 'worfy.request', requestId, op, ...(args === undefined ? {} : { args }) })

// ── the protocol ─────────────────────────────────────────────────────────────

describe('card bridge protocol: the operations', () => {
  it('has exactly these operations, and none of them writes the workflow', () => {
    expect([...CARD_OPS]).toEqual(['data.get', 'data.set', 'session.ask', 'workflow.get', 'workflow.subscribe'])
    expect(CARD_OPS.filter((op) => op.startsWith('workflow.'))).toEqual(['workflow.get', 'workflow.subscribe'])
    for (const op of ['workflow.set', 'ticket.claim', 'ticket.done', 'workflow.update', 'status.set']) {
      expect(parseCardRequest(request(op)).ok).toBe(false)
    }
  })

  it('the bridge and main have exactly these channels: data get and set, the notice of a write, and the three steps of ask', () => {
    const channels = (Object.values(cardApi) as unknown[])
      .filter((value): value is { kind: string; name: string } => typeof value === 'object' && value !== null && 'kind' in value)
      .map((channel) => channel.name)
      .sort()
    expect(channels).toEqual(['cardApi.askFinish', 'cardApi.askPrepare', 'cardApi.confirm', 'cardApi.dataChanged', 'cardApi.dataGet', 'cardApi.dataSet'])
  })

  const valid: Record<(typeof CARD_OPS)[number], unknown> = {
    'data.get': request('data.get'),
    'data.set': request('data.set', { value: { count: 3, items: ['a', null, true] } }),
    'session.ask': request('session.ask', { text: 'Ship ticket 07?' }),
    'workflow.get': request('workflow.get'),
    'workflow.subscribe': request('workflow.subscribe'),
  }

  it.each(CARD_OPS)('%s: a valid request is taken, and keys the protocol does not declare are dropped', (op) => {
    const message = valid[op] as Record<string, unknown>
    const withExtra = {
      ...message,
      extra: 'dropped',
      ...(message.args === undefined ? {} : { args: { ...(message.args as object), extra: 'dropped too' } }),
    }
    const parsed = parseCardRequest(withExtra)
    expect(parsed).toEqual({ ok: true, request: message })
    expect(JSON.stringify(parsed)).not.toContain('dropped')
  })

  it.each([
    ['data.get', request('data.get', 'not an object')],
    ['data.set', request('data.set', { value: undefined })],
    ['data.set', request('data.set', { value: new Date(0) })],
    ['data.set', request('data.set', {})],
    ['session.ask', request('session.ask', { text: 42 })],
    ['session.ask', request('session.ask', { text: '   ' })],
    ['session.ask', request('session.ask', { text: 'x'.repeat(ASK_TEXT_LIMIT + 1) })],
    ['workflow.get', { type: 'worfy.request', requestId: 7, op: 'workflow.get' }],
    ['workflow.subscribe', { type: 'worfy.request', requestId: '', op: 'workflow.subscribe' }],
  ])('%s: an invalid request is refused', (_op, message) => {
    expect(parseCardRequest(message).ok).toBe(false)
  })

  it.each([
    ['a zero-width space', '\u200b'],
    ['a tag character', '\u{e0041}'],
    ['a right-to-left override', '\u202e'],
    ['a bidi isolate', '\u2066'],
    ['ESC', '\u001b'],
    ['a Hangul filler', '\u3164'],
    ['a no-break space', '\u00a0'],
  ])('session.ask: a text with %s is refused, by the bridge and by main: the dialog would not show it', (_name, char) => {
    const text = `Ship ${char}07?`
    const parsed = parseCardRequest(request('session.ask', { text }))
    expect(parsed).toMatchObject({ ok: false, requestId: 'r1' })
    expect(!parsed.ok && parsed.error).toMatch(/characters the dialog does not show/)
    expect(cardApi.cardApiAskPrepare.input.safeParse({ projectId: PROJECT, cardId: 'c1', text }).success).toBe(false)
  })

  it('session.ask: an ordinary text goes as it is, with line breaks, tabs, letters of any script and emoji, up to the limit', () => {
    for (const text of ['Ship 07?\n\n\t- “да”, 進む\n\t- done 🚀', 'x'.repeat(ASK_TEXT_LIMIT)]) {
      expect(parseCardRequest(request('session.ask', { text }))).toEqual({ ok: true, request: request('session.ask', { text }) })
    }
  })

  it('data.set: 1 MB of JSON is taken, one byte more is refused', () => {
    expect(parseCardRequest(request('data.set', { value: jsonOfBytes(CARD_DATA_LIMIT_BYTES) })).ok).toBe(true)
    const over = parseCardRequest(request('data.set', { value: jsonOfBytes(CARD_DATA_LIMIT_BYTES + 1) }))
    expect(over).toMatchObject({ ok: false, requestId: 'r1' })
    expect(!over.ok && over.error).toMatch(/1048576 bytes/)
    // Multi-byte characters count as bytes, not characters.
    expect(parseCardRequest(request('data.set', { value: 'ж'.repeat(CARD_DATA_LIMIT_BYTES / 2) })).ok).toBe(false)
  })

  it('data.set: a value at the limit of depth is taken, a deeper one is refused with the limit and its depth, one that contains itself too', () => {
    const nested = (depth: number): unknown => {
      let value: unknown = 1
      // Arrays and objects count alike.
      for (let level = 0; level < depth; level += 1) value = level % 2 === 0 ? [0, value] : { a: 0, value }
      return value
    }
    const refusal = (value: unknown): string => {
      const parsed = parseCardRequest(request('data.set', { value }))
      return parsed.ok ? 'taken' : parsed.error
    }
    expect(refusal(nested(CARD_DATA_LIMIT_LEVELS))).toBe('taken')
    expect(refusal(nested(CARD_DATA_LIMIT_LEVELS + 1))).toContain('Card data is limited to 200 levels of nesting, this value has 201')
    // The deepest branch counts, whichever place it has among its neighbours.
    for (const uneven of [{ a: nested(CARD_DATA_LIMIT_LEVELS), b: [] }, { a: [], b: nested(CARD_DATA_LIMIT_LEVELS) }]) expect(refusal(uneven)).toContain('this value has 201')
    expect(refusal(nested(50_000))).toContain('Card data is limited to 200 levels of nesting, this value has 50000')

    // postMessage carries both: a value that contains itself, and one part in many places, which is walked once.
    const circle: { rows: unknown[] } = { rows: [] }
    circle.rows.push(circle, circle)
    expect(refusal(circle)).toContain('Card data cannot contain itself')
    let shared: unknown = 1
    for (let level = 0; level < 300; level += 1) shared = [shared, shared]
    expect(refusal(shared)).toContain('this value has 300')
  })

  // worfy-polish ticket 288: in memory a value with shared parts is small, its JSON is not (2^100 numbers here).
  it('data.set: a value whose shared parts make more than 1 MB of JSON is refused at once, one that fits is taken', () => {
    const doubled = (levels: number, inner: unknown): unknown => {
      let value = inner
      for (let level = 0; level < levels; level += 1) value = level % 2 === 0 ? [value, value] : { a: value, b: value }
      return value
    }
    for (const value of [doubled(100, 1), doubled(100, 'text'), { rows: [0, doubled(190, [])] }]) {
      const started = performance.now()
      const parsed = parseCardRequest(request('data.set', { value }))
      expect(performance.now() - started).toBeLessThan(1000)
      expect(!parsed.ok && parsed.error).toMatch(/Card data is limited to 1048576 bytes of JSON/)
      expect(cardApi.cardApiDataSet.input.safeParse({ projectId: 'p', cardId: 'c1', value }).success).toBe(false)
    }
    const fits = doubled(12, { name: 'shared' })
    expect(parseCardRequest(request('data.set', { value: fits }))).toMatchObject({ ok: true, request: { args: { value: fits } } })
  })

  it('jsonByteLength is the length of the JSON in bytes, for any value that fits', () => {
    const list = Object.assign([1], { toJSON: () => ({ list: [1, undefined] }) })
    const dated = { at: new Date(0), toJSON(key: string) { return `at ${key}` } }
    const values: unknown[] = [
      null, true, false, 0, -0, 1.5, -1e21, 1e-7, Number.NaN, Infinity, '', 'text', 'ж🙂', '"\\\n\u0001\u007f\u2028/', '\ud800', '\udc00\ud800', 'a\ud83db',
      [], {}, [[]], [{}], [1, [2, 3], 'x'], { a: 1, 'ж"': [null, { b: false }] }, { '': '' }, JSON.parse('{"__proto__":{"a":1}}'), Object.assign(Object.create(null), { a: 1 }),
      [undefined, () => 1, Symbol('x'), Number.NaN], Object.assign(new Array(3), { 1: 1 }), new Array(5), { a: undefined, b: 1, c: () => 1, d: Symbol('x') }, { a: undefined }, { [Symbol('x')]: 1 },
      new Date(0), list, dated, { dated, rows: [list, dated] }, { a: { toJSON: () => undefined }, b: [{ toJSON: () => undefined }] }, new Map([[1, 2]]),
    ]
    for (const value of values) expect(jsonByteLength(value), JSON.stringify(value)).toBe(new TextEncoder().encode(JSON.stringify(value)).length)
    for (const nothing of [undefined, () => 1, Symbol('x')]) expect(jsonByteLength(nothing)).toBe(0)
  })

  it('jsonByteLength stops past the limit: a value that contains itself, a huge one, and one past the stack of a recursive walk', () => {
    const circle: unknown[] = []
    circle.push(circle)
    const around: Record<string, unknown> = {}
    around.self = { around }
    for (const value of [circle, around, new Array(4_000_000_000), 'x'.repeat(CARD_DATA_LIMIT_BYTES)]) expect(jsonByteLength(value)).toBeGreaterThan(CARD_DATA_LIMIT_BYTES)
    expect(cardDataSchema.safeParse(circle).success).toBe(false)
    let deep: unknown = 1
    for (let level = 0; level < 100_000; level += 1) deep = [deep]
    expect(jsonByteLength(deep)).toBe(200_001)
    // No JSON: the size check passes it on, the schema refuses it.
    expect(cardDataSchema.safeParse(1n).success).toBe(false)
    expect(cardDataSchema.safeParse({ a: undefined }).success).toBe(false)
  })

  it('finds the origin of a Card address, and nothing in other addresses', () => {
    expect(cardOriginOf('worfy-card://c1.0a1b2c3d/index.html')).toEqual({ origin: ORIGIN, cardId: 'c1' })
    expect(cardOriginOf('worfy-card://c1.0a1b2c3d')).toEqual({ origin: ORIGIN, cardId: 'c1' })
    for (const url of ['https://c1.0a1b2c3d/', 'worfy-card://c1.0a1b2c3d.evil/', 'worfy-card://C1.0a1b2c3d/', 'worfy-card://c1.xyz/', 'about:blank', '']) {
      expect(cardOriginOf(url)).toBeNull()
    }
  })

  it('finds the origin of a Card of a Linked machine, with its machine label; never the origin of the own Card', () => {
    const linked = cardOriginOf(`worfy-card://c1.0a1b2c3d.${M}/index.html`)
    expect(linked).toEqual({ origin: `${ORIGIN}.${M}`, cardId: 'c1', machineLabel: M })
    expect(cardOriginOf(`worfy-card://c1.0a1b2c3d.${M}`)).toEqual(linked)
    expect(linked?.origin).not.toBe(cardOriginOf(`${ORIGIN}/index.html`)?.origin)
    expect(cardOriginOf(`${ORIGIN}/index.html`)).not.toHaveProperty('machineLabel')
    for (const url of [`worfy-card://c1.0a1b2c3d.${M}.00000000/`, `worfy-card://c1.0a1b2c3d.${M.slice(0, 31)}g/`, 'worfy-card://c1.0a1b2c3d.89abcdef/', `worfy-card://c1.0a1b2c3d-${M}/`, 'worfy-card://c1.0a1b2c3d./']) {
      expect(cardOriginOf(url), url).toBeNull()
    }
  })

  it('machineLabel: the Machine id without dashes, lower case; two ids never share it; not a UUID — none', () => {
    expect(machineLabel('3F2504E0-4F89-41D3-9A0C-0305E82C3301')).toBe('3f2504e04f8941d39a0c0305e82c3301')
    expect(machineLabel('3f2504e0-4f89-41d3-9a0c-0305e82c3302')).toBe('3f2504e04f8941d39a0c0305e82c3302')
    for (const id of ['', 'm-1', '3f2504e04f8941d39a0c0305e82c3301', '3f2504e0-4f89-41d3-9a0c-0305e82c330', '../3f2504e0-4f89-41d3-9a0c-0305e82c3301']) {
      expect(machineLabel(id), id).toBeNull()
    }
  })

  it('linkedCardUrl turns the address a Linked machine gives into the form with its machine label, and nothing else', () => {
    expect(linkedCardUrl(`${ORIGIN}/index.html`, M)).toBe(`${ORIGIN}.${M}/index.html`)
    expect(linkedCardUrl(`${ORIGIN}/js/app.js?x=1`, M)).toBe(`${ORIGIN}.${M}/js/app.js?x=1`)
    expect(linkedCardUrl(ORIGIN, M)).toBe(`${ORIGIN}.${M}`)
    // Already a Linked machine's form, not a Card address, or not a machine label: none.
    expect(linkedCardUrl(`${ORIGIN}.${M}/index.html`, M)).toBeNull()
    expect(linkedCardUrl('https://c1.0a1b2c3d/index.html', M)).toBeNull()
    expect(linkedCardUrl('file:///etc/hosts', M)).toBeNull()
    expect(linkedCardUrl(`${ORIGIN}/index.html`, '89abcdef')).toBeNull()
    expect(linkedCardUrl(`${ORIGIN}/index.html`, null)).toBeNull()
    // What comes out is read back as the Card of that Linked machine.
    expect(cardOriginOf(linkedCardUrl(`${ORIGIN}/index.html`, M) ?? '')).toEqual({ origin: `${ORIGIN}.${M}`, cardId: 'c1', machineLabel: M })
  })
})

// ── the window's side: who may talk ─────────────────────────────────────────

describe('card bridge: who may talk to it', () => {
  it('ignores a message with a foreign origin, even from the Card frame itself', async () => {
    const { c1, calls, bridge } = setup()
    expect(bridge.receive({ source: c1, origin: OTHER_ORIGIN, data: request('data.get') })).toBe(false)
    expect(bridge.receive({ source: c1, origin: 'https://example.com', data: request('data.get') })).toBe(false)
    expect(bridge.receive({ source: c1, origin: 'null', data: request('data.get') })).toBe(false)
    await tick()
    expect(calls).toEqual([])
    expect(c1.posted).toEqual([])
  })

  it('ignores a message from a frame that is not a Card frame, even with a Card origin', async () => {
    const { calls, bridge, c1 } = setup()
    const stranger = frameWindow()
    expect(bridge.receive({ source: stranger, origin: ORIGIN, data: request('data.get') })).toBe(false)
    expect(bridge.receive({ source: null, origin: ORIGIN, data: request('data.get') })).toBe(false)
    await tick()
    expect(calls).toEqual([])
    expect(stranger.posted).toEqual([])
    expect(c1.posted).toEqual([])
  })

  it('a Card cannot speak for another Card: c2 with c1 origin is ignored, with its own origin it reads only its own data', async () => {
    const { c2, calls, bridge } = setup()
    expect(bridge.receive({ source: c2, origin: ORIGIN, data: request('data.get') })).toBe(false)
    await tick()
    expect(calls).toEqual([])
    expect(bridge.receive({ source: c2, origin: OTHER_ORIGIN, data: request('data.get') })).toBe(true)
    await tick()
    expect(calls).toEqual([['dataGet', 'c2']])
    expect(c2.posted).toEqual([{ message: { type: 'worfy.response', requestId: 'r1', ok: true, data: { saved: 'c2' } }, targetOrigin: OTHER_ORIGIN }])
  })

  it('answers an invalid request that names a request id with an error, and drops one that names none', async () => {
    const { bridge, fromC1, answers, calls } = setup()
    expect(bridge.receive(fromC1(request('data.set', { value: jsonOfBytes(CARD_DATA_LIMIT_BYTES + 1) })))).toBe(true)
    expect(bridge.receive(fromC1({ type: 'worfy.request', op: 'data.get' }))).toBe(false)
    expect(bridge.receive(fromC1('hello'))).toBe(false)
    expect(bridge.receive(fromC1({ type: 'something.else', requestId: 'r2' }))).toBe(false)
    await tick()
    expect(calls).toEqual([])
    expect(answers()).toHaveLength(1)
    expect(answers()[0]).toMatchObject({ type: 'worfy.response', requestId: 'r1', ok: false })
  })
})

// ── the window's side: each operation ────────────────────────────────────────

describe('card bridge: operations through the window', () => {
  it('data.get answers the Card its own data, to its own origin', async () => {
    const { bridge, fromC1, c1, calls } = setup()
    bridge.receive(fromC1(request('data.get')))
    await tick()
    expect(calls).toEqual([['dataGet', 'c1']])
    expect(c1.posted).toEqual([{ message: { type: 'worfy.response', requestId: 'r1', ok: true, data: { saved: 'c1' } }, targetOrigin: ORIGIN }])
  })

  it('data.set passes on the parsed value only, and a value over 1 MB never reaches the backend', async () => {
    const { bridge, fromC1, answers, calls } = setup()
    bridge.receive(fromC1({ ...request('data.set', { value: { n: 1 }, extra: 'no' }), more: 'no' }))
    bridge.receive(fromC1(request('data.set', { value: jsonOfBytes(CARD_DATA_LIMIT_BYTES + 1) }, 'r2')))
    bridge.receive(fromC1(request('data.set', { value: undefined }, 'r3')))
    await tick()
    expect(calls).toEqual([['dataSet', 'c1', { n: 1 }]])
    expect(answers()).toEqual([
      { type: 'worfy.response', requestId: 'r1', ok: true, data: null },
      expect.objectContaining({ requestId: 'r2', ok: false }),
      expect.objectContaining({ requestId: 'r3', ok: false }),
    ])
  })

  it('a backend failure becomes an error answer', async () => {
    const { bridge, fromC1, answers } = setup({ dataGet: () => Promise.reject(new Error('disk full')) })
    bridge.receive(fromC1(request('data.get')))
    await tick()
    expect(answers()).toEqual([{ type: 'worfy.response', requestId: 'r1', ok: false, error: 'disk full' }])
  })

  it('session.ask: sent → {sent: true}; the user said no → {ok: false, canceled: true}; an empty text never asks', async () => {
    let sent = true
    const { bridge, fromC1, answers, calls } = setup({
      ask: (cardId, text) => {
        calls.push(['ask', cardId, text])
        return Promise.resolve({ sent })
      },
    })
    bridge.receive(fromC1(request('session.ask', { text: 'first' }, 'r1')))
    await tick()
    sent = false
    bridge.receive(fromC1(request('session.ask', { text: 'second' }, 'r2')))
    bridge.receive(fromC1(request('session.ask', { text: '' }, 'r3')))
    await tick()
    expect(calls).toEqual([
      ['ask', 'c1', 'first'],
      ['ask', 'c1', 'second'],
    ])
    expect(answers()).toEqual([
      { type: 'worfy.response', requestId: 'r1', ok: true, data: { sent: true } },
      { type: 'worfy.response', requestId: 'r2', ok: false, canceled: true, error: 'The user did not send the message' },
      expect.objectContaining({ requestId: 'r3', ok: false }),
    ])
  })

  it('workflow.get answers the snapshot; workflow.subscribe also sends each new one, only to frames that subscribed and still exist', async () => {
    const { bridge, fromC1, c1, c2, frames } = setup()
    bridge.receive(fromC1(request('workflow.get', undefined, 'g')))
    await tick()
    bridge.publishWorkflow({ ...SNAPSHOT, error: 'not subscribed yet' })
    expect(c1.posted.map((each) => each.message)).toEqual([{ type: 'worfy.response', requestId: 'g', ok: true, data: SNAPSHOT }])

    bridge.receive(fromC1(request('workflow.subscribe', undefined, 's')))
    await tick()
    const next: WorkflowSnapshot = { epics: [], tickets: [], error: 'epic-status failed' }
    bridge.publishWorkflow(next)
    expect(c1.posted.slice(1)).toEqual([
      { message: { type: 'worfy.response', requestId: 's', ok: true, data: SNAPSHOT }, targetOrigin: ORIGIN },
      { message: { type: 'worfy.event', event: 'workflow', data: next }, targetOrigin: ORIGIN },
    ])
    expect(c2.posted).toEqual([])

    // The Card's frame is gone (zoomed out, removed): nothing more is sent to it.
    frames.splice(0, 1)
    bridge.publishWorkflow(SNAPSHOT)
    expect(c1.posted).toHaveLength(3)
  })
})

describe('card bridge: which copies of a Card are stale (worfy-polish ticket 393)', () => {
  /** Two frames of Card c1, and one of c2, over one stored value per Card. */
  function copies(backendOver: Partial<CardBridgeBackend> = {}) {
    const stored = new Map<string, unknown>()
    const maybeStale = vi.fn()
    const windows = { a: frameWindow(), b: frameWindow(), other: frameWindow() }
    const frames: Record<keyof typeof windows, CardFrame> = {
      a: { cardId: 'c1', origin: ORIGIN, window: windows.a },
      b: { cardId: 'c1', origin: ORIGIN, window: windows.b },
      other: { cardId: 'c2', origin: OTHER_ORIGIN, window: windows.other },
    }
    const bridge = createCardBridge({
      frames: () => Object.values(frames),
      onMaybeStale: maybeStale,
      backend: {
        dataGet: (cardId) => Promise.resolve((stored.get(cardId) ?? null) as never),
        dataSet: (cardId, value) => {
          const changed = JSON.stringify(stored.get(cardId) ?? null) !== JSON.stringify(value)
          stored.set(cardId, value)
          return Promise.resolve({ changed })
        },
        ask: () => Promise.resolve({ sent: false }),
        workflow: () => Promise.resolve(SNAPSHOT),
        ...backendOver,
      },
    })
    const send = async (from: keyof typeof frames, op: string, args?: unknown) => {
      const taken = bridge.receive({ source: windows[from], origin: frames[from].origin, data: request(op, args) })
      await tick()
      return taken
    }
    return { bridge, stored, maybeStale, windows, frames, send, stale: () => (['a', 'b', 'other'] as const).filter((each) => bridge.staleness(frames[each]) !== null) }
  }

  it('a write makes the other copies that read the data stale, until they read or write it themselves', async () => {
    const { send, stale, maybeStale } = copies()
    for (const each of ['a', 'b', 'other'] as const) await send(each, 'data.get')
    expect(stale()).toEqual([])

    await send('a', 'data.set', { value: 1 })
    expect(stale()).toEqual(['b'])
    expect(maybeStale).toHaveBeenCalled()
    await send('b', 'data.get')
    expect(stale()).toEqual([])

    await send('b', 'data.set', { value: 2 })
    expect(stale()).toEqual(['a'])
    await send('a', 'data.set', { value: 3 })
    expect(stale()).toEqual(['b'])
  })

  it('a write that changes nothing makes no copy stale, and its page holds the newest data', async () => {
    const { send, stale } = copies()
    for (const each of ['a', 'b'] as const) await send(each, 'data.get')
    await send('a', 'data.set', { value: null })
    expect(stale()).toEqual([])
    await send('a', 'data.set', { value: 1 })
    expect(stale()).toEqual(['b'])
    await send('b', 'data.set', { value: 1 })
    expect(stale()).toEqual([])
  })

  it('tells newer data of another window from that of this one, until the copy reads it', async () => {
    const { bridge, send, frames } = copies()
    for (const each of ['a', 'b'] as const) await send(each, 'data.get')
    await send('a', 'data.set', { value: 1 })
    expect(bridge.staleness(frames.b)).toBe('here')
    bridge.dataWrittenElsewhere('c1')
    expect([bridge.staleness(frames.a), bridge.staleness(frames.b)]).toEqual(['elsewhere', 'elsewhere'])
    // A later write here takes nothing from it: this copy still has not seen the other window's data.
    await send('a', 'data.set', { value: 2 })
    expect([bridge.staleness(frames.a), bridge.staleness(frames.b)]).toEqual([null, 'elsewhere'])
    await send('b', 'data.get')
    await send('a', 'data.set', { value: 3 })
    expect(bridge.staleness(frames.b)).toBe('here')
  })

  it('a write of another window makes every copy here stale', async () => {
    const { bridge, send, stale, maybeStale } = copies()
    for (const each of ['a', 'b', 'other'] as const) await send(each, 'data.get')
    bridge.dataWrittenElsewhere('c1')
    expect(stale()).toEqual(['a', 'b'])
    expect(maybeStale).toHaveBeenCalledTimes(1)
  })

  it('a write on its way makes the other copies stale already; refused, it leaves them as they were', async () => {
    let answer: { resolve: (done: { changed: boolean }) => void; reject: (error: Error) => void } | undefined
    const { send, stale, maybeStale } = copies({ dataSet: () => new Promise((resolve, reject) => (answer = { resolve, reject })) })
    for (const each of ['a', 'b', 'other'] as const) await send(each, 'data.get')
    await send('a', 'data.set', { value: 1 })
    expect(stale()).toEqual(['b'])
    expect(maybeStale).toHaveBeenCalledTimes(1)
    answer?.reject(new Error('read-only'))
    await tick()
    expect(stale()).toEqual([])

    await send('a', 'data.set', { value: 2 })
    answer?.resolve({ changed: true })
    await tick()
    expect(stale()).toEqual(['b'])
  })

  it('a copy that holds no data is not stale, nor one whose read was refused', async () => {
    const unread = copies()
    await unread.send('a', 'data.set', { value: 1 })
    expect(unread.stale()).toEqual([])

    const refused = copies({ dataGet: () => Promise.reject(new Error('no answer')) })
    await refused.send('b', 'data.get')
    await refused.send('a', 'data.set', { value: 1 })
    expect(refused.stale()).toEqual([])
  })

  it('a retired page saves nothing more: what it sends as it closes is old', async () => {
    const { bridge, send, stored, windows } = copies()
    await send('a', 'data.set', { value: 'new' })
    bridge.retire(windows.b)
    expect(await send('b', 'data.set', { value: 'old' })).toBe(false)
    expect(stored.get('c1')).toBe('new')
  })
})

describe('card bridge: card.text, worfy asking a Card', () => {
  it('gets the visible text from that Card only, cut to the limit; another frame cannot answer for it', async () => {
    const { bridge, c1, c2 } = setup()
    const text = bridge.cardText('c1')
    expect(c1.posted).toEqual([{ message: { type: 'worfy.request', requestId: 'w1', op: 'card.text' }, targetOrigin: ORIGIN }])
    const answer = (data: unknown) => ({ type: 'worfy.response', requestId: 'w1', ok: true, data })
    expect(bridge.receive({ source: c2, origin: OTHER_ORIGIN, data: answer({ text: 'forged' }) })).toBe(true)
    bridge.receive({ source: c1, origin: ORIGIN, data: answer({ text: 'y'.repeat(CARD_TEXT_LIMIT + 10), extra: 1 }) })
    expect(await text).toBe('y'.repeat(CARD_TEXT_LIMIT))
  })

  it('answers null for a Card without a frame, or one that does not answer in time', async () => {
    const { bridge } = setup()
    expect(await bridge.cardText('nope')).toBeNull()
    expect(await bridge.cardText('c1')).toBeNull()
  })
})

// ── the IPC channels ─────────────────────────────────────────────────────────

describe('cardApi channels', () => {
  const card = { projectId: PROJECT, cardId: 'c1' }

  it('dataGet / dataSet / askPrepare / confirm / askFinish take a valid call and drop keys they do not declare', () => {
    const askId = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b'
    const prompt = { cardTitle: 'Clock', recipientLabel: 'the Orchestrator', message: 'hi' }
    expect(cardApi.cardApiDataGet.input.parse({ ...card, extra: 1 })).toEqual(card)
    expect(cardApi.cardApiDataSet.input.parse({ ...card, value: { a: 1 }, extra: 1 })).toEqual({ ...card, value: { a: 1 } })
    expect(cardApi.cardApiAskPrepare.input.parse({ ...card, text: 'hi', extra: 1 })).toEqual({ ...card, text: 'hi' })
    expect(cardApi.cardApiAskPrepare.output.parse({ askId, ...prompt, extra: 1 })).toEqual({ askId, ...prompt })
    expect(cardApi.cardApiConfirm.input.parse({ ...prompt, extra: 1 })).toEqual(prompt)
    expect(cardApi.cardApiConfirm.output.parse({ send: true, extra: 1 })).toEqual({ send: true })
    expect(cardApi.cardApiAskFinish.input.parse({ projectId: PROJECT, askId, send: false, extra: 1 })).toEqual({ projectId: PROJECT, askId, send: false })
    expect(cardApi.cardApiAskFinish.output.parse({ sent: true, recipient: 'session', extra: 1 })).toEqual({ sent: true, recipient: 'session' })
    expect(cardApi.cardApiAskFinish.input.safeParse({ projectId: PROJECT, askId: 'not-an-id', send: true }).success).toBe(false)
  })

  it('refuses a wrong Card id, data over 1 MB, data that is not JSON, and an empty or long text', () => {
    expect(cardApi.cardApiDataGet.input.safeParse({ ...card, cardId: '../c1' }).success).toBe(false)
    expect(cardApi.cardApiDataSet.input.safeParse({ ...card, value: jsonOfBytes(CARD_DATA_LIMIT_BYTES + 1) }).success).toBe(false)
    expect(cardApi.cardApiDataSet.input.safeParse({ ...card, value: jsonOfBytes(CARD_DATA_LIMIT_BYTES) }).success).toBe(true)
    expect(cardApi.cardApiDataSet.input.safeParse({ ...card, value: new Map() }).success).toBe(false)
    expect(cardApi.cardApiAskPrepare.input.safeParse({ ...card, text: '' }).success).toBe(false)
    expect(cardApi.cardApiAskPrepare.input.safeParse({ ...card, text: 'x'.repeat(ASK_TEXT_LIMIT + 1) }).success).toBe(false)
  })
})

// ── main: a Card's own data ──────────────────────────────────────────────────

describe('card data in the Project data folder', () => {
  const dataDir = () => join(scratch, 'data')
  const store = () => new CardDataStore((projectId) => {
    if (projectId !== PROJECT) throw new Error(`unknown Project ${projectId}`)
    return join(dataDir(), projectId)
  })

  beforeEach(() => {
    for (const cardId of ['c1', 'c2']) mkdirSync(join(dataDir(), PROJECT, 'cards', cardId), { recursive: true })
  })

  it('keeps each Card its own JSON in <Project data folder>/card-data/<id>.json, and a new store reads it back', () => {
    expect(store().get(PROJECT, 'c1')).toBeNull()
    expect(store().set(PROJECT, 'c1', { count: 2, list: ['ж'] })).toEqual({ bytes: Buffer.byteLength(JSON.stringify({ count: 2, list: ['ж'] })), changed: true })
    store().set(PROJECT, 'c2', 'other')
    expect(readdirSync(join(dataDir(), PROJECT, CARD_DATA_DIR)).sort()).toEqual(['c1.json', 'c2.json'])
    expect(store().get(PROJECT, 'c1')).toEqual({ count: 2, list: ['ж'] })
    expect(store().get(PROJECT, 'c2')).toBe('other')
    store().set(PROJECT, 'c1', null)
    expect(store().get(PROJECT, 'c1')).toBeNull()
  })

  it('refuses data over 1 MB without writing anything, and refuses a bad Card id or an unknown Project', () => {
    expect(() => store().set(PROJECT, 'c1', jsonOfBytes(CARD_DATA_LIMIT_BYTES + 1))).toThrow(/refusing to write/)
    expect(existsSync(join(dataDir(), PROJECT, CARD_DATA_DIR, 'c1.json'))).toBe(false)
    expect(() => store().set(PROJECT, '../c1', 1)).toThrow(/not a valid Card id/)
    expect(() => store().get('other-0000000f', 'c1')).toThrow(/unknown Project/)
  })

  it('refuses the data of a Card whose folder is gone, and writes nothing', () => {
    expect(() => store().set(PROJECT, 'c3', { count: 1 })).toThrow('Card c3 was deleted: its data is not saved')
    expect(existsSync(join(dataDir(), PROJECT, CARD_DATA_DIR))).toBe(false)
  })
})

// ── main: session.ask ────────────────────────────────────────────────────────

/** session.ask as the window runs it: prepare, the user's answer, finish. */
async function askOnce(ask: CardAsk, projectId: string, cardId: string, text: string, answer: () => Promise<boolean> | boolean) {
  const prepared = await ask.prepare(projectId, cardId, text)
  return ask.finish(projectId, prepared.askId, await answer())
}

describe('session.ask', () => {
  function deps(over: Partial<CardAskDeps> & { confirmAnswer?: boolean } = {}) {
    const questions: AskQuestion[] = []
    const sent: { sessionId: string; text: string }[] = []
    const result: CardAskDeps = {
      nodes: () => [{ id: 'c1', kind: 'card', x: 0, y: 0, w: 1, h: 1, hidden: false, locked: false, pinned: false, tags: [], data: { lastEditor: 'sdk-b' } }],
      sessions: () => [
        { sessionId: 'sdk-a', sdkSessionId: 'sdk-a', cwd: '/', state: 'idle' },
        { sessionId: 'sdk-b', sdkSessionId: 'sdk-b', cwd: '/', state: 'idle' },
      ],
      orchestrator: () => Promise.resolve('orch'),
      cardTitle: () => Promise.resolve('Clock'),
      refuseUnattended: (question) => void questions.push(question),
      send: (sessionId, text) => void sent.push({ sessionId, text }),
      ...over,
    }
    return { deps: result, questions, sent, answer: () => over.confirmAnswer ?? true }
  }

  it('without "Send" nothing reaches any Session; the dialog named the Card, the recipient and the text', async () => {
    const { deps: d, questions, sent, answer } = deps({ confirmAnswer: false })
    expect(await askOnce(new CardAsk(d), PROJECT, 'c1', 'Ship 07?', answer)).toEqual({ sent: false, recipient: null })
    expect(sent).toEqual([])
    expect(questions).toEqual([
      {
        cardId: 'c1',
        cardTitle: 'Clock',
        recipient: { kind: 'session', sessionId: 'sdk-b', sdkSessionId: 'sdk-b' },
        recipientLabel: 'Session sdk-b, which last edited this Card',
        message: askMessage('Clock', 'c1', 'Ship 07?'),
      },
    ])
  })

  it('goes to the Orchestrator when the last editor is not live, or the Card has none', async () => {
    const closed = deps({ sessions: () => [{ sessionId: 'sdk-b', sdkSessionId: 'sdk-b', cwd: '/', state: 'closed' }] })
    expect(await askOnce(new CardAsk(closed.deps), PROJECT, 'c1', 'hi', closed.answer)).toEqual({ sent: true, recipient: 'orchestrator' })
    expect(closed.sent).toEqual([{ sessionId: 'orch', text: askMessage('Clock', 'c1', 'hi') }])
    expect(closed.questions[0]?.recipientLabel).toBe('the Orchestrator')

    const none = deps({ nodes: () => [] })
    expect(await askOnce(new CardAsk(none.deps), PROJECT, 'c1', 'hi', none.answer)).toEqual({ sent: true, recipient: 'orchestrator' })
    expect(none.sent.map((each) => each.sessionId)).toEqual(['orch'])
  })

  it('shows one question per Card at a time', async () => {
    let release: (answer: boolean) => void = () => undefined
    const { deps: d, sent } = deps()
    const ask = new CardAsk(d)
    const first = askOnce(ask, PROJECT, 'c1', 'one', () => new Promise<boolean>((resolve) => (release = resolve)))
    await tick()
    await expect(ask.prepare(PROJECT, 'c1', 'two')).rejects.toThrow(/already has a question/)
    release(true)
    expect(await first).toEqual({ sent: true, recipient: 'session' })
    expect(sent.map((each) => each.text)).toEqual([askMessage('Clock', 'c1', 'one')])
  })

  it('reads the last editor from the Card Node only', () => {
    const node = (id: string, kind: string, data: Record<string, unknown>) => ({ id, kind, x: 0, y: 0, w: 1, h: 1, hidden: false, locked: false, pinned: false, tags: [], data })
    expect(lastEditorOf([node('c1', 'note', { lastEditor: 'x' })], 'c1')).toBeNull()
    expect(lastEditorOf([node('c1', 'card', { lastEditor: 7 })], 'c1')).toBeNull()
    expect(lastEditorOf([node('c1', 'card', { lastEditor: 'x' })], 'c1')).toBe('x')
  })

  it('with "Send", reaches exactly the Session that last edited the Card, on the fake agent', async () => {
    const repo = join(scratch, 'repo')
    const dataDir = join(scratch, 'data')
    const cardsDir = join(dataDir, PROJECT, 'cards')
    const scriptsDir = join(scratch, 'scripts')
    mkdirSync(repo)
    mkdirSync(cardsDir, { recursive: true })
    mkdirSync(scriptsDir)
    // Session A writes the Card first, then B: B is the last editor. Each turn ends; the Session waits for the next message.
    writeFileSync(join(scriptsDir, 'session-a.jsonl'), turnScript('a', `${cardsDir}/c1/index.html`))
    writeFileSync(join(scriptsDir, 'session-b.jsonl'), turnScript('b', `${cardsDir}/c1/app.js`))

    const layout = new LayoutStore((projectId) => join(dataDir, projectId), { write: () => undefined })
    layout.apply(PROJECT, { op: 'create', node: { id: 'c1', kind: 'card', x: 0, y: 0, w: 360, h: 280, data: {} } })
    const canvasDeps: CanvasDeps = {
      projects: () => [{ id: PROJECT, name: 'demo', path: repo }],
      dataDir: (projectId) => join(dataDir, projectId),
      layout,
      workflow: () => Promise.resolve({ epics: [], tickets: [], error: null }),
    }
    // The fake agent in place of Claude Code; it records every user message it is given.
    const received = new Map<string, string[]>()
    const fake = fakeQueryFactory({ scriptsDir, script: (request) => request.resume ?? 'none' })
    const factory: QueryFactory = async (request) => {
      const id = request.resume ?? 'none'
      const prompt: QueryRequest['prompt'] = {
        async *[Symbol.asyncIterator]() {
          for await (const message of request.prompt) {
            const content = message.message.content
            received.set(id, [...(received.get(id) ?? []), typeof content === 'string' ? content : JSON.stringify(content)])
            yield message
          }
        },
      }
      const query = await fake({ ...request, prompt })
      const canvas = await canvasForSession({ cwd: request.cwd, resume: request.resume }, canvasDeps)
      return canvas ? canvas.observe(query) : query
    }
    const registry = new SessionRegistry(factory)
    const turn = (sdkId: string) =>
      new Promise<void>((resolve) => {
        const session = registry.start(repo, sdkId, (_id, event) => {
          if (event.type === 'result') resolve()
        })
        session.send('write the card')
      })
    await turn('session-a')
    await turn('session-b')
    expect(lastEditorOf(layout.get(PROJECT).layout.nodes, 'c1')).toBe('session-b')

    let answer = false
    const timers: (() => void)[] = []
    const ask = new CardAsk({
      nodes: (projectId) => layout.get(projectId).layout.nodes,
      sessions: () => registry.list(),
      orchestrator: () => Promise.reject(new Error('no Orchestrator in this test')),
      cardTitle: () => Promise.resolve('Clock'),
      refuseUnattended: () => undefined,
      send: (sessionId, text) => registry.get(sessionId).send(text),
      setTimer: (run) => timers.push(run),
      clearTimer: () => undefined,
    })
    expect(await askOnce(ask, PROJECT, 'c1', 'Is 07 done?', () => answer)).toEqual({ sent: false, recipient: null })
    await tick()
    expect(received.get('session-a')).toEqual(['write the card'])
    expect(received.get('session-b')).toEqual(['write the card'])

    // The pause after a Cancel passes.
    timers.at(-1)?.()
    answer = true
    expect(await askOnce(ask, PROJECT, 'c1', 'Is 07 done?', () => answer)).toEqual({ sent: true, recipient: 'session' })
    await vi.waitFor(() => expect(received.get('session-b')).toEqual(['write the card', askMessage('Clock', 'c1', 'Is 07 done?')]))
    expect(received.get('session-a')).toEqual(['write the card'])
    registry.closeAll()
  })
})

type QueryRequest = Parameters<QueryFactory>[0]

/** One fake-agent turn that writes `file`: init, the Write tool call, the result. */
function turnScript(name: string, file: string): string {
  const lines = [
    { fake: 'wait_message' },
    { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: [], mcp_servers: [], model: 'fake', permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], uuid: `${name}-1` },
    {
      type: 'assistant',
      message: { id: `msg-${name}`, type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: `${name}-tool`, name: 'Write', input: { file_path: file, content: 'x' } }] },
      parent_tool_use_id: null,
      session_id: '{{session}}',
      uuid: `${name}-2`,
    },
    { type: 'result', subtype: 'success', is_error: false, result: 'done', total_cost_usd: 0, duration_ms: 1, num_turns: 1, session_id: '{{session}}', uuid: `${name}-3` },
  ]
  return lines.map((line) => JSON.stringify(line)).join('\n') + '\n'
}

// ── the workflow snapshot ────────────────────────────────────────────────────

describe('workflow snapshot', () => {
  async function fixtureModel(): Promise<WorkflowModel> {
    const root = join(scratch, 'repo')
    cpSync(join(import.meta.dirname, '../fixtures/worfy-mvp-epic'), join(root, '.scratch', 'worfy-mvp'), { recursive: true })
    const stdout = readFileSync(join(root, '.scratch', 'worfy-mvp', 'epic-status.json'), 'utf8')
    return { ...(await enrichSnapshot(root, parseEpicStatus(stdout))), branchErrors: [] }
  }

  it('gives the Tickets of the worfy-mvp Epic with blockers and Waves, read-only data and nothing else', async () => {
    const model = await fixtureModel()
    const snapshot = workflowSnapshot(model, undefined)
    expect(workflowSnapshotSchema.parse(snapshot)).toEqual(snapshot)
    expect(snapshot.epics).toEqual([{ epic: 'worfy-mvp', title: model.epics[0]?.title ?? null }])
    expect(snapshot.tickets).toHaveLength(33)
    expect(snapshot.tickets.every((ticket) => ticket.epic === 'worfy-mvp')).toBe(true)
    const t26 = snapshot.tickets.find((ticket) => ticket.num === 26)
    expect(t26).toMatchObject({ num: 26, state: 'open', blockedBy: [10, 17, 24, 25], wave: 9, gate: null, pr: null, ci: null })
    expect(t26?.title).toMatch(/^26 — API Карточки/)
    expect(snapshot.tickets.find((ticket) => ticket.num === 1)?.wave).toBe(1)
    // Only what the snapshot declares: no file lists, raw statuses or paths of the checkout.
    expect(Object.keys(t26 ?? {}).sort()).toEqual(['blockedBy', 'ci', 'epic', 'gate', 'num', 'pr', 'state', 'title', 'wave'])
    expect(JSON.stringify(snapshot)).not.toContain(model.root)
  })

  it('carries the gate of a Ticket worktree and the PR and CI of its branch', async () => {
    const model = await fixtureModel()
    const checks: ChecksSnapshot = {
      root: model.root,
      worktrees: [{ path: `${model.root}/.claude/worktrees/26`, branch: 'worfy-mvp/26', gate: { outcome: 'green', source: 'marker', at: null } }],
      pulls: [{ number: 30, url: 'https://github.com/x/y/pull/30', state: 'OPEN', branch: 'worfy-mvp/26', ci: 'running', verdict: null }],
      gh: { available: true, error: null, intervalMs: 60_000 },
    }
    const t26 = workflowSnapshot(model, checks).tickets.find((ticket) => ticket.num === 26)
    expect(t26).toMatchObject({ gate: 'green', pr: { number: 30, state: 'OPEN', url: 'https://github.com/x/y/pull/30' }, ci: 'running' })
    const offline = workflowSnapshot(model, { ...checks, gh: { available: false, error: 'offline', intervalMs: 60_000 } })
    expect(offline.tickets.find((ticket) => ticket.num === 26)).toMatchObject({ gate: 'green', pr: null, ci: null })
  })

  it('in a Project of one repository the PR of a fork is the Ticket\'s by its PR: line, whatever its Repo: line says, as on the badge (worfy-polish ticket 599)', async () => {
    const read = await fixtureModel()
    const model = { ...read, tickets: read.tickets.map((ticket) => (ticket.num === 26 ? { ...ticket, repo: 'app', pr: 30 } : ticket)) }
    const checks: ChecksSnapshot = {
      root: model.root,
      worktrees: [],
      pulls: [{ number: 30, url: 'https://github.com/x/y/pull/30', state: 'OPEN', branch: 'patch-1', ci: 'running', verdict: null, foreignFork: true }],
      gh: { available: true, error: null, intervalMs: 60_000 },
    }
    const pullIn = (isOnlyRepo: boolean) => workflowSnapshot(model, checks, isOnlyRepo).tickets.find((ticket) => ticket.num === 26)!.pr?.number
    expect([pullIn(true), pullIn(false)]).toEqual([30, undefined])
  })
})

// ── the runtime inside a Card ────────────────────────────────────────────────

/** A Card window for the runtime: its parent records what it is sent; `deliver` plays a message event. */
function cardWindow(bodyText = 'Clock 12:00') {
  const posted: { message: Record<string, unknown>; targetOrigin: string }[] = []
  const parent = { postMessage: (message: unknown, targetOrigin: string) => void posted.push({ message: message as Record<string, unknown>, targetOrigin }) }
  const listeners: ((event: { source: unknown; data: unknown }) => void)[] = []
  const host: CardRuntimeHost & { worfy?: WorfyCardApi } = {
    parent,
    addEventListener: (_type, listener) => void listeners.push(listener),
    document: { body: { innerText: bodyText, textContent: bodyText } },
  }
  const deliver = (data: unknown, source: unknown = parent) => {
    for (const listener of listeners) listener({ source, data })
  }
  const api = () => {
    if (!host.worfy) throw new Error('window.worfy is not installed')
    return host.worfy
  }
  return { host, posted, parent, deliver, api }
}

describe('window.worfy, the runtime inside a Card', () => {
  it('wraps each operation in a Promise over a request to the parent, and takes answers from the parent only', async () => {
    const card = cardWindow()
    installWorfyCard(card.host)
    const got = card.api().data.get()
    expect(card.posted).toEqual([{ message: { type: 'worfy.request', requestId: 'c1', op: 'data.get' }, targetOrigin: '*' }])
    card.deliver({ type: 'worfy.response', requestId: 'c1', ok: true, data: 'forged' }, { postMessage: () => undefined })
    card.deliver({ type: 'worfy.response', requestId: 'c1', ok: true, data: { n: 1 } })
    expect(await got).toEqual({ n: 1 })

    const set = card.api().data.set({ n: 2 })
    expect(card.posted[1]?.message).toEqual({ type: 'worfy.request', requestId: 'c2', op: 'data.set', args: { value: { n: 2 } } })
    card.deliver({ type: 'worfy.response', requestId: 'c2', ok: false, error: 'too big' })
    await expect(set).rejects.toThrow('too big')
  })

  it('ask resolves {sent: true}, or {sent: false, canceled: true} when the user said no', async () => {
    const card = cardWindow()
    installWorfyCard(card.host)
    const first = card.api().ask('one')
    const second = card.api().ask('two')
    expect(card.posted.map((each) => each.message.args)).toEqual([{ text: 'one' }, { text: 'two' }])
    card.deliver({ type: 'worfy.response', requestId: 'c1', ok: true, data: { sent: true } })
    card.deliver({ type: 'worfy.response', requestId: 'c2', ok: false, canceled: true, error: 'no' })
    expect(await first).toEqual({ sent: true })
    expect(await second).toEqual({ sent: false, canceled: true })
  })

  it('workflow.subscribe: one request, the answer and each event to every listener, until it stops', async () => {
    const card = cardWindow()
    installWorfyCard(card.host)
    const seen: unknown[] = []
    const stop = card.api().workflow.subscribe((snapshot) => seen.push(['a', snapshot]))
    card.api().workflow.subscribe((snapshot) => seen.push(['b', snapshot]))
    expect(card.posted.map((each) => each.message.op)).toEqual(['workflow.subscribe'])
    card.deliver({ type: 'worfy.response', requestId: 'c1', ok: true, data: 1 })
    await tick()
    card.deliver({ type: 'worfy.event', event: 'workflow', data: 2 })
    stop()
    card.deliver({ type: 'worfy.event', event: 'workflow', data: 3 })
    card.api().workflow.subscribe((snapshot) => seen.push(['c', snapshot]))
    await tick()
    expect(seen).toEqual([['a', 1], ['b', 1], ['a', 2], ['b', 2], ['b', 3], ['c', 3]])
    expect(card.posted).toHaveLength(1)
  })

  it('answers card.text from the parent with its visible text, cut to 100 000 characters', () => {
    const card = cardWindow('z'.repeat(CARD_TEXT_LIMIT + 5))
    installWorfyCard(card.host)
    card.deliver({ type: 'worfy.request', requestId: 'w1', op: 'card.text' }, { postMessage: () => undefined })
    expect(card.posted).toEqual([])
    card.deliver({ type: 'worfy.request', requestId: 'w1', op: 'card.text' })
    expect(card.posted).toEqual([{ message: { type: 'worfy.response', requestId: 'w1', ok: true, data: { text: 'z'.repeat(CARD_TEXT_LIMIT) } }, targetOrigin: '*' }])
  })

  it('window.worfy cannot be replaced by the Card', () => {
    const card = cardWindow()
    installWorfyCard(card.host)
    const before = card.api()
    expect(() => Object.assign(card.host, { worfy: {} })).toThrow(TypeError)
    expect(card.api()).toBe(before)
    expect(Object.isFrozen(before.data)).toBe(true)
  })
})

describe('the runtime in every Card page (worfy-card:// protocol)', () => {
  it('the script the protocol inserts is self-contained: run on its own, it installs window.worfy', async () => {
    const card = cardWindow()
    new Function('window', CARD_RUNTIME_SCRIPT)(card.host)
    const got = card.api().workflow.get()
    card.deliver({ type: 'worfy.response', requestId: 'c1', ok: true, data: 'snapshot' })
    expect(await got).toBe('snapshot')
  })

  it('goes at the start of <head>, else after <html>, the doctype, or at the very start', () => {
    const tag = `<script data-worfy-runtime>${CARD_RUNTIME_SCRIPT}</script>`
    expect(injectCardRuntime('<!doctype html><html lang="en"><HEAD data-x="1"><title>T</title></HEAD><body><header>h</header></body></html>')).toBe(
      `<!doctype html><html lang="en"><HEAD data-x="1">${tag}<title>T</title></HEAD><body><header>h</header></body></html>`,
    )
    expect(injectCardRuntime('<html><body><header>x</header></body></html>')).toBe(`<html>${tag}<body><header>x</header></body></html>`)
    expect(injectCardRuntime('<!DOCTYPE html><p>x</p>')).toBe(`<!DOCTYPE html>${tag}<p>x</p>`)
    expect(injectCardRuntime('<p>x</p>')).toBe(`${tag}<p>x</p>`)
  })

  it('is served in each HTML file of a Card, not in its other files, and the file on disk stays as it was', async () => {
    const cardDir = join(scratch, 'cards', 'c1')
    mkdirSync(cardDir, { recursive: true })
    const html = '<!doctype html><html><head><title>Clock</title></head><body></body></html>'
    writeFileSync(join(cardDir, 'index.html'), html)
    writeFileSync(join(cardDir, 'app.js'), 'window.x = 1')
    const handle = createCardHandler(() => join(scratch, 'cards'))
    const page = await (await handle({ url: `${ORIGIN}/index.html`, method: 'GET' })).text()
    expect(page).toBe(injectCardRuntime(html))
    expect(page.indexOf('data-worfy-runtime')).toBeLessThan(page.indexOf('<title>'))
    expect(await (await handle({ url: `${ORIGIN}/app.js`, method: 'GET' })).text()).toBe('window.x = 1')
    expect(await (await handle({ url: `${ORIGIN}/index.html`, method: 'HEAD' })).text()).toBe('')
    expect(readFileSync(join(cardDir, 'index.html'), 'utf8')).toBe(html)
  })
})

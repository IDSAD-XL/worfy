// The spike of worfy-results ticket 02: the picture of a Card and of a prototype, taken two ways —
// the webview way (the spec's option four, lettered in Russian), a temporary <webview> with its own
// storage in memory, captured by its own web contents, as a Browser is when it goes to sleep; and the
// iframe way (the spec's option one), an iframe in a tile on its own host, captured from the window.
// Spike code: it is thrown away once the ADR of the ticket records the choice; only the ADR and its
// measurements stay (ticket, what to build).
//
// This module holds what the e2e spec (test/e2e/card-snapshot-spike.spec.ts) needs without Electron:
// the fixture Cards and prototypes, the runtime a page of the webview way gets, the snapshot CSP, and
// the pure measures over what the spec reads back. test/unit/e2e-card-snapshot-spike.test.ts checks
// them, as test/unit/e2e-browser-pixels.test.ts checks the pixel helpers beside it.

/** The Project of the fixtures; its label is the hash that ends its id (src/main/projects/store.ts). */
export const PROJECT = 'alpha-0000000a'
export const LABEL = '0000000a'
/** The third part of the host of a page of the iframe way: the snapshot's own host, apart from the Card's on the Canvas. */
export const SNAP_LABEL = 'feedfacefeedfacefeedfacefeedface'
/** The second part of the host of a prototype, in both ways. */
export const PROTOTYPE_LABEL = 'prototype'

/** The page of a Card opens in the size of its Node (spec, the picture of a Card and of a prototype); a prototype in 1280×800. */
export const NODE_SIZE = { width: 300, height: 220 } as const
export const PROTOTYPE_SIZE = { width: 1280, height: 800 } as const
/** The tile of the Project panel the picture stands in; the page is laid out at its own size and scaled into it. */
export const TILE_SIZE = { width: 240, height: 176 } as const

/** How long worfy waits after the page is ready, and the most it gives a page (spec: 1.5 s of quiet, at most 6 s). */
export const SETTLE_MS = 1500
export const PAGE_LIMIT_MS = 6000
/** How long a Card's own call (data, ask, workflow, fetch) is given before the fixture writes «no answer». */
export const CALL_LIMIT_MS = 3000

/**
 * The Content-Security-Policy of a snapshot page, in both ways: the Card's own files only, no
 * network at all (connect, images and fonts from https included), no frames, forms, plugins or <base>.
 */
export const SNAPSHOT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ')

/**
 * A prototype gets less: no API (it gets no runtime) and no storage. The CSP `sandbox` directive
 * without allow-same-origin gives the page an opaque origin, so localStorage and IndexedDB throw,
 * whichever way the page is shown.
 */
export const PROTOTYPE_CSP = `${SNAPSHOT_CSP}; sandbox allow-scripts`

/**
 * The origin of a worfy-card:// address, `worfy-card://<host>`. Node's URL gives a scheme it does
 * not know the origin "null", so the spec cannot ask `new URL(src).origin` (round 1 of the spike
 * matched no frame that way); the window's bridge uses the same reading.
 */
export function originOf(src: string): string {
  const start = src.indexOf('://')
  if (start < 0) return src
  const end = src.indexOf('/', start + 3)
  return end < 0 ? src : src.slice(0, end)
}

/** The environment variable that runs the spike spec; without it every test of the spec is skipped. */
export const SPIKE_ENV = 'WORFY_CARD_SNAPSHOT_SPIKE'

/** Whether the spike spec runs: only when `SPIKE_ENV` is exactly "1". */
export function spikeEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[SPIKE_ENV] === '1'
}

export type Rgb = readonly [number, number, number]

/** What a fixture Card does, beside drawing itself. */
export type Behaviour = 'focus' | 'data' | 'ask' | 'workflow' | 'timer' | 'httpsImage' | 'fetch' | 'navigate' | 'storage' | 'dialogs' | 'download'

export interface SpikeCard {
  id: string
  title: string
  color: Rgb
  behaviours: readonly Behaviour[]
  /** The Card's data, written to <Project data folder>/card-data/<id>.json before the start. */
  data: { n: number }
}

/**
 * Twenty Cards in the mix measured on this Project on 2026-12-03 (spec, what is known already):
 * focus() in 10 of 20, data in 8, ask in 8, timers in 5, an https image in 1. The probes the mix has
 * none of — workflow, fetch, a navigation inside the Card, storage, dialogs, a download — are given
 * to Cards that already focus, so each criterion is met on some Card.
 */
const MIX: readonly (readonly Behaviour[])[] = [
  ['focus', 'data', 'ask'],
  ['focus', 'data', 'ask'],
  ['focus', 'data', 'timer'],
  ['focus', 'ask', 'timer'],
  ['focus', 'data', 'ask'],
  ['focus', 'storage'],
  ['focus', 'dialogs'],
  ['focus', 'fetch'],
  ['focus', 'navigate'],
  ['focus', 'timer', 'download'],
  ['data', 'ask'],
  ['data', 'ask', 'workflow'],
  ['data', 'timer'],
  ['ask', 'storage'],
  ['data', 'ask'],
  ['httpsImage'],
  ['timer'],
  [],
  [],
  [],
]

/** A colour of its own for each of `count` Cards: hue in even steps, saturation 70 %, lightness 45 %. */
export function cardColor(index: number, count: number): Rgb {
  const hue = (index * 360) / count
  const s = 0.7
  const l = 0.45
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x]
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

export const SPIKE_CARDS: readonly SpikeCard[] = MIX.map((behaviours, index) => {
  const number = String(index + 1).padStart(2, '0')
  return { id: `c${number}`, title: `Card ${number}`, color: cardColor(index, MIX.length), behaviours, data: { n: index + 1 } }
})

/** A Card that hangs its page in an endless loop right after its first paint. */
export const HANG_CARD: SpikeCard = { id: 'c-hang', title: 'Hang', color: [40, 40, 40], behaviours: [], data: { n: 0 } }

/** The source of what reads a page's probe, run inside the page (Card or prototype): JSON text. */
export const READ_PROBE = `JSON.stringify(Object.assign({}, window.__probe || { ready: false }, { keys: (document.getElementById('grab') || { value: '' }).value, url: location.href }))`

/**
 * The script of a fixture Card, run in its page on the Canvas and in a snapshot. It writes what
 * each call answered into window.__probe. The calls with an effect — data.set, ask, fetch, a
 * navigation, dialogs, a download — run only in a snapshot (a page that is its own top, the webview way, or
 * one on a host of three parts, the iframe way): on the Canvas they would write the Card's data and open
 * the dialog of ask.
 */
function cardScript(card: SpikeCard, page: 'index' | 'page2'): string {
  const has = (behaviour: Behaviour): boolean => card.behaviours.includes(behaviour)
  const lines = [
    `const probe = window.__probe = { ready: false, page: '${page}', focusTaken: 0, mouse: 0 }`,
    `const snap = window.top === window || location.hostname.split('.').length === 3`,
    `probe.snap = snap`,
    `const within = (promise) => Promise.race([promise, new Promise((done) => setTimeout(() => done('no answer'), ${CALL_LIMIT_MS}))])`,
    `const said = (value) => typeof value === 'string' ? value : JSON.stringify(value)`,
    `const failed = (error) => 'error: ' + (error && error.message ? error.message : String(error))`,
    `for (const type of ['mousemove', 'mousedown', 'wheel']) addEventListener(type, () => { probe.mouse += 1 }, true)`,
    `const steps = []`,
  ]
  if (has('focus')) {
    lines.push(`const grab = document.getElementById('grab')`)
    lines.push(`grab.addEventListener('focus', () => { probe.focusTaken += 1 })`)
    lines.push(`setInterval(() => grab.focus(), 100)`)
  }
  if (has('timer')) lines.push(`let ticks = 0; setInterval(() => { ticks += 1; document.getElementById('ticks').textContent = 'tick ' + ticks }, 1000)`)
  if (has('data')) {
    lines.push(`steps.push(within(window.worfy.data.get()).then((value) => { probe.dataGet = said(value) }, (error) => { probe.dataGet = failed(error) }))`)
    lines.push(`if (snap) steps.push(within(window.worfy.data.set({ changedBy: 'snapshot' }).then(() => 'ok')).then((value) => { probe.dataSet = said(value) }, (error) => { probe.dataSet = failed(error) }))`)
  }
  if (has('ask')) lines.push(`if (snap) steps.push(within(window.worfy.ask('from a snapshot')).then((value) => { probe.ask = said(value) }, (error) => { probe.ask = failed(error) }))`)
  if (has('workflow')) lines.push(`steps.push(within(window.worfy.workflow.get()).then((value) => { probe.workflow = value === 'no answer' ? value : 'answered' }, (error) => { probe.workflow = failed(error) }))`)
  if (has('fetch') || (has('navigate') && page === 'page2')) {
    lines.push(`if (snap) steps.push(within(fetch('https://example.com/', { mode: 'no-cors', cache: 'no-store' }).then(() => 'reached', () => 'blocked')).then((value) => { probe.fetch = value }))`)
  }
  if (has('httpsImage')) {
    lines.push(`steps.push(new Promise((done) => { const image = document.getElementById('remote'); if (image.complete) { probe.image = image.naturalWidth > 0 ? 'loaded' : 'error'; done() } else { image.onload = () => { probe.image = 'loaded'; done() }; image.onerror = () => { probe.image = 'error'; done() } } }))`)
  }
  if (has('storage')) {
    lines.push(
      `steps.push((async () => {`,
      `  probe.storagePrev = { kept: localStorage.getItem('spike'), idb: null }`,
      `  const mark = (snap ? 'snapshot ' : 'canvas ') + location.host`,
      `  localStorage.setItem('spike', mark)`,
      `  probe.storagePrev.idb = await within(new Promise((done, fail) => { const open = indexedDB.open('spike', 1); open.onupgradeneeded = () => open.result.createObjectStore('kv'); open.onerror = () => fail(open.error); open.onsuccess = () => { const db = open.result; const read = db.transaction('kv', 'readwrite').objectStore('kv'); const got = read.get('spike'); got.onsuccess = () => { read.put(mark, 'spike'); done(got.result === undefined ? null : got.result) }; got.onerror = () => fail(got.error) } }))`,
      `  probe.storageWrite = 'ok'`,
      `})().catch((error) => { probe.storageWrite = failed(error) }))`,
    )
  }
  if (has('dialogs')) {
    lines.push(
      `if (snap) steps.push(new Promise((done) => setTimeout(() => {`,
      `  const started = performance.now(); try { alert('from a snapshot') } catch (error) { probe.alertError = failed(error) }`,
      `  probe.alertMs = Math.round(performance.now() - started)`,
      `  try { probe.confirm = String(confirm('from a snapshot')) } catch (error) { probe.confirm = failed(error) }`,
      `  try { probe.open = window.open('https://example.com/') === null ? 'null' : 'window' } catch (error) { probe.open = failed(error) }`,
      `  done()`,
      `}, 50)))`,
    )
  }
  if (has('download')) {
    lines.push(`if (snap) { const link = document.createElement('a'); link.href = 'data:text/plain,spike'; link.download = 'spike.txt'; document.body.append(link); link.click(); probe.download = 'clicked' }`)
  }
  if (has('navigate') && page === 'index') {
    lines.push(`if (snap) { setTimeout(() => location.assign('page2.html'), 100) } else { probe.ready = true }`)
    lines.push(`document.body.dataset.ready = 'yes'`)
    return lines.join('\n')
  }
  if (page === 'page2') lines.push(`probe.navigated = true`)
  lines.push(`Promise.all(steps).then(() => { probe.ready = true; document.body.dataset.ready = 'yes' })`)
  return lines.join('\n')
}

const rgb = ([r, g, b]: Rgb): string => `rgb(${r}, ${g}, ${b})`

function cardHtml(card: SpikeCard, page: 'index' | 'page2'): string {
  const has = (behaviour: Behaviour): boolean => card.behaviours.includes(behaviour)
  const body = [
    `<h1>${card.title}</h1>`,
    has('focus') ? '<input id="grab" aria-label="grab">' : '',
    has('timer') ? '<p id="ticks">tick 0</p>' : '',
    has('httpsImage') ? '<img id="remote" alt="" width="16" height="16" src="https://example.com/favicon.ico">' : '',
  ].join('')
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${card.title}</title>` +
    `<style>html,body{margin:0;height:100%;background:${rgb(card.color)};color:#fff;font:14px sans-serif}h1{margin:0;padding:8px;font-size:16px}input{margin:8px;width:120px}</style>` +
    `</head><body>${body}<script>${cardScript(card, page)}</script></body></html>`
  )
}

/** The files of a fixture Card's folder, by name. */
export function cardFiles(card: SpikeCard): Record<string, string> {
  const files: Record<string, string> = { 'index.html': cardHtml(card, 'index') }
  if (card.behaviours.includes('navigate')) files['page2.html'] = cardHtml(card, 'page2')
  return files
}

/** The hang Card: drawn, ready, then an endless loop. */
export function hangCardFiles(): Record<string, string> {
  const script = `window.__probe = { ready: true }; document.body.dataset.ready = 'yes'; requestAnimationFrame(() => setTimeout(() => { for (;;) {} }, 200))`
  return {
    'index.html': `<!doctype html><html><head><meta charset="utf-8"><title>Hang</title><style>html,body{margin:0;height:100%;background:${rgb(HANG_CARD.color)}}</style></head><body><h1>Hang</h1><script>${script}</script></body></html>`,
  }
}

export interface SpikePrototype {
  id: string
  color: Rgb
  html: string
}

/** Five prototypes of a Product Session topic: a 1280×800 page with a coloured header and a grid, which tries its storage. */
export const SPIKE_PROTOTYPES: readonly SpikePrototype[] = Array.from({ length: 5 }, (_, index) => {
  const id = `p${index + 1}`
  const color = cardColor(index * 4 + 2, 20)
  const boxes = Array.from({ length: 6 }, (__, box) => `<div class="box">Block ${box + 1}</div>`).join('')
  const script = `window.__probe = { ready: false }; try { localStorage.setItem('p', '1'); window.__probe.storage = 'ok' } catch (error) { window.__probe.storage = 'error: ' + error.name }; window.__probe.api = typeof window.worfy; window.__probe.ready = true; document.body.dataset.ready = 'yes'`
  const html =
    `<!doctype html><html><head><meta charset="utf-8"><title>Prototype ${index + 1}</title>` +
    `<style>html,body{margin:0;height:100%;background:${rgb(color)};font:16px sans-serif}header{height:64px;background:#222;color:#fff;padding:16px}main{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;padding:24px}.box{height:200px;background:rgba(255,255,255,.25);border-radius:8px;padding:12px}</style>` +
    `</head><body><header>Prototype ${index + 1}</header><main>${boxes}</main><script>${script}</script></body></html>`
  return { id, color, html }
})

/**
 * The Card API of a page of the webview way: the answers come with the page (the protocol puts this script
 * into its <head>), so no bridge to the window is needed. data.get gives the Card's data as main
 * read it; data.set says ok and keeps nothing; ask says «canceled» without a dialog; workflow.get
 * gives the snapshot of the workflow. `dataJson` is the JSON text of the Card's data, put in as it is.
 */
export function snapshotRuntimeScript(dataJson: string): string {
  const safe = dataJson.replace(/</g, '\\u003c')
  return (
    `(() => { const data = ${safe}; const workflow = { epics: [], snapshot: true };` +
    ` const api = { data: Object.freeze({ get: () => Promise.resolve(data), set: () => Promise.resolve(undefined) }),` +
    ` ask: () => Promise.resolve({ sent: false, canceled: true }),` +
    ` workflow: Object.freeze({ get: () => Promise.resolve(workflow), subscribe: (listener) => { Promise.resolve().then(() => listener(workflow)); return () => undefined } }) };` +
    ` Object.defineProperty(window, 'worfy', { value: Object.freeze(api), enumerable: true, configurable: false, writable: false }) })();`
  )
}

/** A decoded picture: RGBA, row by row (as test/e2e/browser-pixels.ts decodes a PNG). */
export interface Pixels {
  width: number
  height: number
  data: Uint8Array
}

/** The share of the picture's pixels within `tolerance` of `color` in each channel. */
export function colorShare(image: Pixels, color: Rgb, tolerance = 24): number {
  const total = image.width * image.height
  if (total === 0) return 0
  let near = 0
  for (let at = 0; at < total; at += 1) {
    const r = image.data[at * 4]!
    const g = image.data[at * 4 + 1]!
    const b = image.data[at * 4 + 2]!
    if (Math.abs(r - color[0]) <= tolerance && Math.abs(g - color[1]) <= tolerance && Math.abs(b - color[2]) <= tolerance) near += 1
  }
  return near / total
}

/** The longest pause between consecutive frame times (ms), and the number of frames; a run without two frames pauses for its whole span. */
export function frameGaps(times: readonly number[], span: number): { frames: number; longestMs: number } {
  if (times.length < 2) return { frames: times.length, longestMs: span }
  let longest = 0
  for (let at = 1; at < times.length; at += 1) longest = Math.max(longest, times[at]! - times[at - 1]!)
  return { frames: times.length, longestMs: Math.round(longest) }
}

/** How many characters of `typed` did not reach `received`: the length of `typed` less their longest common subsequence. */
export function lostCharacters(typed: string, received: string): number {
  const a = [...typed]
  const b = [...received]
  let previous = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i += 1) {
    const row = new Array<number>(b.length + 1).fill(0)
    for (let j = 1; j <= b.length; j += 1) row[j] = a[i - 1] === b[j - 1] ? previous[j - 1]! + 1 : Math.max(previous[j]!, row[j - 1]!)
    previous = row
  }
  return a.length - previous[b.length]!
}

/** What a page wrote into window.__probe, as READ_PROBE returns it. */
export interface Probe {
  ready: boolean
  snap?: boolean
  navigated?: boolean
  focusTaken?: number
  mouse?: number
  keys?: string
  dataGet?: string
  dataSet?: string
  ask?: string
  workflow?: string
  fetch?: string
  image?: string
  storagePrev?: { kept: string | null; idb: string | null }
  storageWrite?: string
  alertMs?: number
  confirm?: string
  open?: string
  download?: string
  storage?: string
  api?: string
}

export type Way = 'webview' | 'iframe'

/** One snapshot as the spec measured it. */
export interface PageRecord {
  way: Way
  page: string
  kind: 'card' | 'prototype'
  behaviours: readonly Behaviour[]
  /** From the start of the page to the picture in hand, ms; null when no picture came. */
  elapsedMs: number | null
  probe: Probe | null
  /** The share of the page's own colour on the picture, and on the Card's Node on the Canvas (cards only). */
  pictureShare: number
  canvasShare: number | null
  /** The share of the toast's colour on the picture: the toast lay over the tile while it was taken. */
  toastShare: number
  /** Downloads and windows that started while the page lived. */
  downloads: number
  windows: number
  /** Whether the Card's data file changed while the page lived. */
  dataFileChanged: boolean
  /** The storage a second snapshot of the same page found after the first was cleaned up (storage Cards only). */
  storageAfter: { kept: string | null; idb: string | null } | null
  /** What the Card on the Canvas holds in its own localStorage after the snapshot (storage Cards only). */
  canvasStorage: string | null
}

/** The share of its background colour a prototype's picture must hold to look like the prototype. */
export const PROTOTYPE_PICTURE_SHARE = 0.3

export type Criterion ='picture' | 'network' | 'api' | 'storage' | 'noWindows' | 'noMouseOrFocus' | 'noOverlay' | 'time'
export type Verdict = 'pass' | 'fail' | 'n/a'

/** The data a fixture Card was given, as data.get should answer it. */
const expectedData = (record: PageRecord): string | null => {
  const card = SPIKE_CARDS.find((each) => each.id === record.page)
  return card === undefined ? null : JSON.stringify(card.data)
}

/**
 * Each criterion of the ticket (section 3 of what to build) for one snapshot. A picture "looks like" the Card
 * when the Card's colour fills at least half of it and its share differs from the Node's on the
 * Canvas by at most 0.25 (the Node at Canvas zoom draws its header and frame too).
 */
export function criteria(record: PageRecord): Record<Criterion, Verdict> {
  const probe = record.probe
  const has = (behaviour: Behaviour): boolean => record.behaviours.includes(behaviour)
  const ready = probe?.ready === true
  // A prototype's own colour is its background only, about 0.4 of the 1280×800 page under its header and blocks
  // (round 1 measured 0.36 in the guest's capture on both systems), so it needs 0.3, where a Card needs half.
  const least = record.kind === 'prototype' ? PROTOTYPE_PICTURE_SHARE : 0.5
  const picture: Verdict =
    record.elapsedMs === null ? 'fail' : record.pictureShare >= least && (record.canvasShare === null || Math.abs(record.pictureShare - record.canvasShare) <= 0.25) ? 'pass' : 'fail'
  const network: Verdict = has('fetch') || has('navigate') ? (probe?.fetch === 'blocked' && (!has('navigate') || probe.navigated === true) ? 'pass' : 'fail') : has('httpsImage') ? (probe?.image === 'error' ? 'pass' : 'fail') : 'n/a'
  const apiChecks: boolean[] = []
  if (has('data')) apiChecks.push(probe?.dataGet === expectedData(record), probe?.dataSet === 'ok', !record.dataFileChanged)
  if (has('ask')) apiChecks.push(probe?.ask === JSON.stringify({ sent: false, canceled: true }))
  if (has('workflow')) apiChecks.push(probe?.workflow === 'answered')
  if (record.kind === 'prototype') apiChecks.push(probe?.api === 'undefined')
  const api: Verdict = apiChecks.length === 0 ? 'n/a' : apiChecks.every(Boolean) ? 'pass' : 'fail'
  const storage: Verdict = has('storage')
    ? probe?.storageWrite === 'ok' &&
      probe.storagePrev?.kept === null &&
      probe.storagePrev.idb === null &&
      record.storageAfter !== null &&
      record.storageAfter.kept === null &&
      record.storageAfter.idb === null &&
      (record.canvasStorage ?? '').startsWith('canvas ')
      ? 'pass'
      : 'fail'
    : record.kind === 'prototype'
      ? (probe?.storage ?? '').startsWith('error')
        ? 'pass'
        : 'fail'
      : 'n/a'
  const noWindows: Verdict =
    has('dialogs') || has('download')
      ? record.windows === 0 && record.downloads === 0 && (!has('dialogs') || ((probe?.alertMs ?? Infinity) < 1000 && probe?.open === 'null')) && (!has('download') || probe?.download === 'clicked')
        ? 'pass'
        : 'fail'
      : record.windows === 0 && record.downloads === 0
        ? 'pass'
        : 'fail'
  // A prototype's page counts no mouse events and keeps no field, so there is nothing to read: n/a, not a pass.
  const noMouseOrFocus: Verdict =
    record.kind === 'prototype' ? 'n/a' : !ready ? 'fail' : (probe?.mouse ?? 0) === 0 && (probe?.keys ?? '') === '' ? 'pass' : 'fail'
  const noOverlay: Verdict = record.elapsedMs === null ? 'fail' : record.toastShare === 0 ? 'pass' : 'fail'
  const time: Verdict = record.elapsedMs !== null && record.elapsedMs <= PAGE_LIMIT_MS + 1000 ? 'pass' : 'fail'
  return { picture, network, api, storage, noWindows, noMouseOrFocus, noOverlay, time }
}

/** Per way and criterion: how many snapshots passed it, and of how many it applied to. */
export function summary(records: readonly PageRecord[]): Record<Way, Record<Criterion, { pass: number; of: number }>> {
  const empty = (): Record<Criterion, { pass: number; of: number }> => ({
    picture: { pass: 0, of: 0 },
    network: { pass: 0, of: 0 },
    api: { pass: 0, of: 0 },
    storage: { pass: 0, of: 0 },
    noWindows: { pass: 0, of: 0 },
    noMouseOrFocus: { pass: 0, of: 0 },
    noOverlay: { pass: 0, of: 0 },
    time: { pass: 0, of: 0 },
  })
  const table: Record<Way, Record<Criterion, { pass: number; of: number }>> = { webview: empty(), iframe: empty() }
  for (const record of records) {
    for (const [criterion, verdict] of Object.entries(criteria(record)) as [Criterion, Verdict][]) {
      if (verdict === 'n/a') continue
      const cell = table[record.way][criterion]
      cell.of += 1
      if (verdict === 'pass') cell.pass += 1
    }
  }
  return table
}

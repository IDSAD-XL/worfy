// The rules of the list of Results (src/shared/results/rules.ts; worfy-results ticket 03, ADR-0120 points 1, 3 and 4):
// what counts as a Result, the order of the list, the screenshots of one Ticket in one tile with "+N", the light and
// the dark shot of one screen as one screenshot, the time of each kind and where each comes from. And the parts of
// src/main/results/times.ts that read git's answers: the additions and the versions of a prototype.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResultsHub } from '../../src/main/results/hub'
import { parseAdded, parseVersions } from '../../src/main/results/times'
import { resultFileUrl } from '../../src/shared/images'
import type { Result } from '../../src/shared/results/result'
import { resultSchema } from '../../src/shared/results/result'
import {
  assembleResults,
  evidenceResultOf,
  fileTime,
  isPrototypeFile,
  orderResults,
  prototypeOf,
  prototypeResultId,
  prototypeTime,
  resultTiles,
  themeOf,
  type ResultFacts,
  type WorkflowFacts,
} from '../../src/shared/results/rules'
import type { EvidenceItem, EvidenceLine } from '../../src/shared/workflow/types'

const SHA = 'a'.repeat(40)
const T = (iso: string): number => Date.parse(iso)

const line = (kind: string, ref: string, verdict: 'pass' | 'fail' = 'pass'): EvidenceLine => ({ kind, verdict, ref, platform: 'mac', copy: 'dev', sha: 'abcdef1', scrub: null, line: 9 })
const item = (...evidence: EvidenceLine[]): EvidenceItem => ({ index: 1, text: 'The panel', checked: false, manual: true, needs: null, evidence, errors: [], line: 8, state: 'verified', reason: null })

const NONE: ResultFacts = { cards: [], prototypes: [], workflow: null, saved: [] }

function workflow(own: Partial<WorkflowFacts>): WorkflowFacts {
  return { epics: [], tickets: [], commit: SHA, added: new Map(), fallback: T('2026-12-01T00:00:00Z'), ...own }
}

const ids = (results: readonly Result[]): string[] => results.map((result) => result.id)

describe('what counts as a Result', () => {
  it('a screenshot line that passed and names an image of the Epic’s evidence folder; a video line naming a clip', () => {
    expect(evidenceResultOf('e', line('screenshot', '`../evidence/03-panel.png`'))).toEqual({ kind: 'screenshot', path: 'e/evidence/03-panel.png' })
    expect(evidenceResultOf('e', line('screenshot', '`../evidence/shots/03-panel.webp`'))).toEqual({ kind: 'screenshot', path: 'e/evidence/shots/03-panel.webp' })
    expect(evidenceResultOf('e', line('video', '`../evidence/03-drag.webm`'))).toEqual({ kind: 'clip', path: 'e/evidence/03-drag.webm' })
    expect(evidenceResultOf('e', line('video', '`../evidence/03-drag.mp4`'))).toEqual({ kind: 'clip', path: 'e/evidence/03-drag.mp4' })
  })

  it('not a line that failed, of another kind, naming no file in backticks, a file outside the evidence folder, or a file of another kind', () => {
    expect(evidenceResultOf('e', line('screenshot', '`../evidence/03-panel.png`', 'fail'))).toBeNull()
    expect(evidenceResultOf('e', line('test-run', '`../evidence/03-panel.png`'))).toBeNull()
    expect(evidenceResultOf('e', line('screenshot', 'agent over CDP, kept locally'))).toBeNull()
    expect(evidenceResultOf('e', line('screenshot', '`../spec.png`'))).toBeNull()
    expect(evidenceResultOf('e', line('screenshot', '`../../../evidence/x.png`'))).toBeNull()
    expect(evidenceResultOf('e', line('screenshot', '`/tmp/x.png`'))).toBeNull()
    expect(evidenceResultOf('e', line('screenshot', '`../evidence/03-drag.webm`'))).toBeNull()
    expect(evidenceResultOf('e', line('video', '`../evidence/03-panel.png`'))).toBeNull()
  })

  it('not a ref with a backslash or a colon: Windows would read it as a way out of the evidence folder or onto a disk', () => {
    expect(evidenceResultOf('e', line('screenshot', '`../evidence/..\\..\\x.png`'))).toBeNull()
    expect(evidenceResultOf('e', line('screenshot', '`../evidence\\03-panel.png`'))).toBeNull()
    expect(evidenceResultOf('e', line('screenshot', '`C:/evidence/x.png`'))).toBeNull()
    expect(evidenceResultOf('e', line('screenshot', '`../evidence/C:x.png`'))).toBeNull()
  })

  it('a prototype is an .html file of a topic folder, not a hidden one nor another file', () => {
    expect(['prototype-panel.html', 'Prototype.HTML', 'old.htm'].map(isPrototypeFile)).toEqual([true, true, true])
    expect(['.draft.html', 'map.md', 'mind-map.json', 'page.html.bak'].map(isPrototypeFile)).toEqual([false, false, false, false])
  })

  it('a Card, a prototype, a screenshot, a clip, a Code story file and a story made by the button, each by its contract', () => {
    const results = assembleResults({
      cards: [{ cardId: 'c1', title: 'Plan', changedAt: T('2026-12-01T10:00:00Z'), session: null, link: null }],
      prototypes: [{ topic: 'parity', file: 'p.html', open: 'docs/product/parity/p.html', title: null, mtimeMs: T('2026-12-01T09:00:00Z'), blob: null, versions: null }],
      workflow: workflow({
        epics: [{ epic: 'e', title: 'Epic E', stories: [{ kind: 'pr', path: 'e/stories/03-list.md', ticket: '03', version: 'v' }] }],
        tickets: [{ epic: 'e', num: 3, title: 'The list', pr: 12, evidence: [item(line('screenshot', '`../evidence/03-a.png`'), line('video', '`../evidence/03-b.webm`'), line('review', 'PR #12'))] }],
      }),
      saved: [{ key: 'o/r#7', savedAt: '2026-11-30T08:00:00.000Z', kind: 'pr', title: 'PR #7', epic: null, ticket: null, pr: 7 }],
    })
    expect(results.map((result) => result.kind).sort()).toEqual(['card', 'clip', 'prototype', 'screenshot', 'story', 'story'])
    for (const result of results) expect(resultSchema.safeParse(result).success).toBe(true)
    expect(results.find((result) => result.kind === 'card')).toMatchObject({ title: 'Plan', image: { status: 'none', reason: 'not-taken' }, open: { kind: 'card', cardId: 'c1' } })
    // A prototype with no <title> is named by its file.
    expect(results.find((result) => result.kind === 'prototype')).toMatchObject({ title: 'p', open: { kind: 'file', path: 'docs/product/parity/p.html' } })
    expect(results.find((result) => result.kind === 'clip')).toMatchObject({ image: { status: 'evidence', path: 'e/evidence/03-b.webm', darkPath: null, commit: SHA }, open: { kind: 'evidence', path: 'e/evidence/03-b.webm' } })
    expect(results.find((result) => result.id === 'story:e/stories/03-list.md')).toMatchObject({ title: 'The list', image: { status: 'none', reason: 'story' }, open: { kind: 'story', path: 'e/stories/03-list.md' } })
    expect(results.find((result) => result.id === 'saved-story:o/r#7')).toMatchObject({ kind: 'story', open: { kind: 'saved-story', key: 'o/r#7' } })
  })

  it('a Project without Code stories and Evidence has only what it has; without anything, an empty list', () => {
    expect(assembleResults(NONE)).toEqual([])
    const results = assembleResults({ ...NONE, cards: [{ cardId: 'c1', title: null, changedAt: 1, session: null, link: null }] })
    expect(results.map((result) => result.title)).toEqual(['c1'])
  })

  it('one file named by two lines of a Ticket is one Result', () => {
    const results = assembleResults({ ...NONE, workflow: workflow({ tickets: [{ epic: 'e', num: 3, title: 'T', pr: null, evidence: [item(line('screenshot', '`../evidence/03-a.png`')), item(line('screenshot', '`../evidence/03-a.png`'))] }] }) })
    expect(ids(results)).toEqual(['screenshot:e/evidence/03-a.png'])
  })
})

describe('the order: newest first', () => {
  it('sorts by time, newest first, and Results of one time by id', () => {
    const at = (id: string, iso: string): Result => ({ id, kind: 'card', title: id, at: iso, origin: { session: null, epic: null, ticket: null, pr: null, topic: null }, image: { status: 'none', reason: 'not-taken' }, open: { kind: 'card', cardId: id } })
    const ordered = orderResults([at('b', '2026-12-01T00:00:00.000Z'), at('c', '2026-12-03T00:00:00.000Z'), at('a', '2026-12-01T00:00:00.000Z'), at('d', '2026-11-01T00:00:00.000Z')])
    expect(ids(ordered)).toEqual(['c', 'a', 'b', 'd'])
  })

  it('the assembled list of every kind comes newest first', () => {
    const results = assembleResults({
      cards: [{ cardId: 'old-card', title: null, changedAt: T('2026-11-01T00:00:00Z'), session: null, link: null }],
      prototypes: [{ topic: 't', file: 'new.html', open: 'x', title: null, mtimeMs: T('2026-12-03T00:00:00Z'), blob: null, versions: null }],
      workflow: workflow({ tickets: [{ epic: 'e', num: 1, title: 'T', pr: null, evidence: [item(line('screenshot', '`../evidence/01-a.png`'))] }], added: new Map([['e/evidence/01-a.png', T('2026-12-02T00:00:00Z')]]) }),
      saved: [],
    })
    expect(ids(results)).toEqual(['prototype:t/new.html', 'screenshot:e/evidence/01-a.png', 'card:old-card'])
  })
})

describe('the tiles: the screenshots of one Ticket in one tile with "+N"; a Code story never a tile', () => {
  const facts: ResultFacts = {
    ...NONE,
    cards: [{ cardId: 'c', title: null, changedAt: T('2026-12-01T05:00:00Z'), session: null, link: null }],
    workflow: workflow({
      epics: [{ epic: 'e', title: null, stories: [{ kind: 'epic', path: 'e/story.md', ticket: null, version: 'v' }] }],
      tickets: [
        { epic: 'e', num: 3, title: 'Three', pr: null, evidence: [item(...['a', 'b', 'c', 'd', 'e', 'f'].map((name) => line('screenshot', `\`../evidence/03-${name}.png\``)))] },
        { epic: 'e', num: 4, title: 'Four', pr: null, evidence: [item(line('screenshot', '`../evidence/04-a.png`'), line('video', '`../evidence/04-clip.webm`'), line('video', '`../evidence/04-clip2.webm`'))] },
      ],
      added: new Map([
        ...['a', 'b', 'c', 'd', 'e', 'f'].map((name, n): [string, number] => [`e/evidence/03-${name}.png`, T('2026-12-02T00:00:00Z') + n * 60_000]),
        ['e/evidence/04-a.png', T('2026-12-01T00:00:00Z')],
        ['e/evidence/04-clip.webm', T('2026-12-03T00:00:00Z')],
        ['e/evidence/04-clip2.webm', T('2026-12-03T01:00:00Z')],
        ['e/story.md', T('2026-12-04T00:00:00Z')],
      ]),
    }),
  }

  it('six screenshots of Ticket 03 make one tile, its newest, with +5; clips and Cards a tile each; the story none', () => {
    const tiles = resultTiles(assembleResults(facts))
    expect(tiles.map((tile) => [tile.result.id, tile.more])).toEqual([
      ['clip:e/evidence/04-clip2.webm', 0],
      ['clip:e/evidence/04-clip.webm', 0],
      ['screenshot:e/evidence/03-f.png', 5],
      ['card:c', 0],
      ['screenshot:e/evidence/04-a.png', 0],
    ])
  })
})

describe('two themes of one screen are one screenshot', () => {
  it('reads the theme from the file name', () => {
    expect(themeOf('e/evidence/09-panel-dark.png')).toEqual({ screen: 'e/evidence/09-panel.png', theme: 'dark' })
    expect(themeOf('e/evidence/09-panel-light.png')).toEqual({ screen: 'e/evidence/09-panel.png', theme: 'light' })
    expect(themeOf('e/evidence/09-panel.png')).toBeNull()
  })

  it('the light and the dark shot of a screen make one screenshot, whichever line comes first; its time is the newer one', () => {
    for (const order of [
      ['dark', 'light'],
      ['light', 'dark'],
    ]) {
      const results = assembleResults({
        ...NONE,
        workflow: workflow({
          tickets: [{ epic: 'e', num: 9, title: 'T', pr: null, evidence: [item(...order.map((theme) => line('screenshot', `\`../evidence/09-panel-${theme}.png\``)), line('screenshot', '`../evidence/09-other-light.png`'))] }],
          added: new Map([
            ['e/evidence/09-panel-light.png', T('2026-12-01T00:00:00Z')],
            ['e/evidence/09-panel-dark.png', T('2026-12-02T00:00:00Z')],
            ['e/evidence/09-other-light.png', T('2026-11-01T00:00:00Z')],
          ]),
        }),
      })
      expect(results.map((result) => [result.id, result.image, result.at])).toEqual([
        ['screenshot:e/evidence/09-panel-light.png', { status: 'evidence', path: 'e/evidence/09-panel-light.png', darkPath: 'e/evidence/09-panel-dark.png', commit: SHA }, '2026-12-02T00:00:00.000Z'],
        ['screenshot:e/evidence/09-other-light.png', { status: 'evidence', path: 'e/evidence/09-other-light.png', darkPath: null, commit: SHA }, '2026-11-01T00:00:00.000Z'],
      ])
    }
  })
})

describe('a screenshot with no theme in its name beside themed ones (worfy-polish 537)', () => {
  /** The light and the dark file of each screenshot made of the files `names`, in the order the Evidence names them. */
  const files = (...names: string[]): (string | null)[][] =>
    assembleResults({
      ...NONE,
      workflow: workflow({
        tickets: [{ epic: 'e', num: 9, title: 'T', pr: null, evidence: [item(...names.map((name) => line('screenshot', `\`../evidence/${name}\``)))] }],
        added: new Map(names.map((name) => [`e/evidence/${name}`, T('2026-12-01T00:00:00Z')])),
      }),
    })
      .map(({ image }) => (image.status === 'evidence' ? [image.path, image.darkPath].map((path) => path?.split('/').at(-1) ?? null) : []))
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))

  it('is a screenshot of its own beside the pair, in whatever order they are named', () => {
    const both = [
      ['home-light.png', 'home-dark.png'],
      ['home.png', null],
    ]
    expect(files('home.png', 'home-light.png', 'home-dark.png')).toEqual(both)
    expect(files('home-dark.png', 'home.png', 'home-light.png')).toEqual(both)
    expect(files('home-light.png', 'home-dark.png', 'home.png')).toEqual(both)
  })

  it('is never the dark shot of a light one; a dark shot alone takes it as its light one', () => {
    expect(files('home.png', 'home-light.png')).toEqual([
      ['home-light.png', null],
      ['home.png', null],
    ])
    expect(files('home-dark.png', 'home.png')).toEqual([['home.png', 'home-dark.png']])
    expect(files('home-dark.png')).toEqual([['home-dark.png', null]])
  })
})

describe('the time of each kind (ADR-0120, point 3)', () => {
  it('a Card: the last change of its files', () => {
    const [card] = assembleResults({ ...NONE, cards: [{ cardId: 'c', title: null, changedAt: T('2026-12-03T10:20:30Z'), session: null, link: null }] })
    expect(card!.at).toBe('2026-12-03T10:20:30.000Z')
  })

  it('a prototype changed on disk, whose version main never had: its time on disk', () => {
    const versions = new Map([['b'.repeat(40), T('2026-11-20T00:00:00Z')]])
    expect(prototypeTime({ blob: 'c'.repeat(40), mtimeMs: T('2026-12-03T00:00:00Z'), versions })).toEqual({ at: T('2026-12-03T00:00:00Z'), from: 'disk' })
  })

  it('a prototype that matches a version of main: the commit that brought that version, not its time on disk', () => {
    const versions = new Map([
      ['b'.repeat(40), T('2026-11-20T00:00:00Z')],
      ['c'.repeat(40), T('2026-11-10T00:00:00Z')],
    ])
    // The folder lags behind main: its file is the older version, which main had.
    expect(prototypeTime({ blob: 'c'.repeat(40), mtimeMs: T('2026-12-03T00:00:00Z'), versions })).toEqual({ at: T('2026-11-10T00:00:00Z'), from: 'commit' })
    const [prototype] = assembleResults({ ...NONE, prototypes: [{ topic: 't', file: 'p.html', open: 'x', title: 'P', mtimeMs: T('2026-12-03T00:00:00Z'), blob: 'b'.repeat(40), versions }] })
    expect(prototype!.at).toBe('2026-11-20T00:00:00.000Z')
  })

  it('a prototype with no main branch to ask (Silent mode), or not read: its time on disk', () => {
    expect(prototypeTime({ blob: 'b'.repeat(40), mtimeMs: 5, versions: null })).toEqual({ at: 5, from: 'disk' })
    expect(prototypeTime({ blob: null, mtimeMs: 6, versions: new Map([['b'.repeat(40), 1]]) })).toEqual({ at: 6, from: 'disk' })
  })

  it('a screenshot, a clip and a Code story file: the commit that added the file to main', () => {
    const results = assembleResults({
      ...NONE,
      workflow: workflow({
        epics: [{ epic: 'e', title: 'E', stories: [{ kind: 'epic', path: 'e/story.md', ticket: null, version: 'v' }] }],
        tickets: [{ epic: 'e', num: 3, title: 'T', pr: null, evidence: [item(line('screenshot', '`../evidence/03-a.png`'), line('video', '`../evidence/03-b.webm`'))] }],
        added: new Map([
          ['e/evidence/03-a.png', T('2026-11-01T00:00:00Z')],
          ['e/evidence/03-b.webm', T('2026-11-02T00:00:00Z')],
          ['e/story.md', T('2026-11-03T00:00:00Z')],
        ]),
      }),
    })
    expect(Object.fromEntries(results.map((result) => [result.id, result.at]))).toEqual({
      'screenshot:e/evidence/03-a.png': '2026-11-01T00:00:00.000Z',
      'clip:e/evidence/03-b.webm': '2026-11-02T00:00:00.000Z',
      'story:e/story.md': '2026-11-03T00:00:00.000Z',
    })
  })

  it('read from main, a file whose addition git cannot tell takes the time of the commit read; read from the folder, a file not on disk is no Result', () => {
    expect(fileTime('e/evidence/x.png', { added: new Map(), fallback: 42 })).toBe(42)
    expect(fileTime('e/evidence/x.png', { added: new Map(), fallback: null })).toBeNull()
    const tickets = [{ epic: 'e', num: 3, title: 'T', pr: null, evidence: [item(line('screenshot', '`../evidence/03-a.png`'))] }]
    expect(assembleResults({ ...NONE, workflow: workflow({ tickets, commit: null, fallback: null }) })).toEqual([])
  })

  it('a Code story made by the button: when worfy kept it', () => {
    const [story] = assembleResults({ ...NONE, saved: [{ key: 'epic:e', savedAt: '2026-12-02T03:04:05.000Z', kind: 'epic', title: 'e', epic: 'e', ticket: null, pr: null }] })
    expect(story!.at).toBe('2026-12-02T03:04:05.000Z')
  })
})

describe('where each Result comes from (ADR-0120, point 4)', () => {
  const results = assembleResults({
    cards: [{ cardId: 'c', title: 'C', changedAt: 4, session: 'sess-1', link: { epic: 'e', num: 3 } }],
    prototypes: [{ topic: 'parity', file: 'p.html', open: 'x', title: 'P', mtimeMs: 3, blob: null, versions: null }],
    workflow: workflow({
      epics: [{ epic: 'e', title: 'E', stories: [{ kind: 'pr', path: 'e/stories/03-x.md', ticket: '03', version: 'v' }] }],
      tickets: [{ epic: 'e', num: 3, title: 'T', pr: 77, evidence: [item(line('screenshot', '`../evidence/03-a.png`'))] }],
      added: new Map([
        ['e/evidence/03-a.png', 2],
        ['e/stories/03-x.md', 1],
      ]),
    }),
    saved: [{ key: 'o/r#8', savedAt: '2026-12-01T00:00:00.000Z', kind: 'pr', title: 'Eight', epic: 'e', ticket: 4, pr: 8 }],
  })
  const origin = (id: string) => results.find((result) => result.id === id)?.origin

  it('a Card: the Session that changed it last and the Ticket it is linked to', () => {
    expect(origin('card:c')).toEqual({ session: 'sess-1', epic: 'e', ticket: 3, pr: null, topic: null })
  })
  it('a prototype: its topic', () => {
    expect(origin('prototype:parity/p.html')).toEqual({ session: null, epic: null, ticket: null, pr: null, topic: 'parity' })
  })
  it('a screenshot: its Ticket and the Ticket’s PR', () => {
    expect(origin('screenshot:e/evidence/03-a.png')).toEqual({ session: null, epic: 'e', ticket: 3, pr: 77, topic: null })
  })
  it('a Code story: its PR and Ticket, from its file or from the story made by the button', () => {
    expect(origin('story:e/stories/03-x.md')).toEqual({ session: null, epic: 'e', ticket: 3, pr: 77, topic: null })
    expect(origin('saved-story:o/r#8')).toEqual({ session: null, epic: 'e', ticket: 4, pr: 8, topic: null })
  })
})

describe('the files of a Result for a Linked machine (worfy-results ticket 13)', () => {
  it('a prototype’s Result id is the one the list gives it, and prototypeOf reads its topic and file back', () => {
    const results = assembleResults({ ...NONE, prototypes: [{ topic: 'parity', file: 'board.html', open: 'x/board.html', title: null, mtimeMs: 1, blob: null, versions: null }] })
    expect(results[0]!.id).toBe(prototypeResultId('parity', 'board.html'))
    expect(prototypeOf(results[0]!)).toEqual({ topic: 'parity', file: 'board.html' })
  })

  it('the address of a Result file names the Linked machine, the Result, the Project, the theme and the version — no path of a file', () => {
    const url = new URL(resultFileUrl('shop-0a1b2c3d', 'screenshot:e/evidence/03-a.png', 'dark', 'f'.repeat(32), SHA))
    expect(url.protocol).toBe('worfy-image:')
    expect(url.hostname).toBe(`results.${'f'.repeat(32)}`)
    expect(decodeURIComponent(url.pathname.slice(1))).toBe('screenshot:e/evidence/03-a.png')
    expect(url.pathname.split('/')).toHaveLength(2)
    expect(Object.fromEntries(url.searchParams)).toEqual({ project: 'shop-0a1b2c3d', part: 'dark', key: SHA })
  })

  it('the hub finds a Result by id in the list it keeps for a subscribed window, without reading again; otherwise reads once', async () => {
    const card = assembleResults({ ...NONE, cards: [{ cardId: 'c', title: null, changedAt: 1, session: null, link: null }] })[0]!
    const hub = new ResultsHub({ read: () => Promise.resolve([card]), follow: () => () => undefined })
    expect(await hub.find('p', 'card:c')).toEqual(card)
    expect(await hub.find('p', 'card:other')).toBeNull()
    expect(hub.reads).toBe(0)
    await hub.subscribe('p', 1, () => undefined)
    expect(hub.reads).toBe(1)
    expect(await hub.find('p', 'card:c')).toEqual(card)
    expect(hub.reads).toBe(1)
    hub.close()
  })
})

describe('the hub reads a Project at most once a second (src/main/results/hub.ts)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('folds a burst of events into one read once the second since the last read is over, and sends a changed list once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let changed: () => void = () => undefined
    let version = 0
    const card = (n: number): Result => assembleResults({ ...NONE, cards: [{ cardId: 'c', title: `v${String(n)}`, changedAt: 1, session: null, link: null }] })[0]!
    const hub = new ResultsHub(
      {
        read: () => Promise.resolve([card(version)]),
        follow: (_projectId, listener) => ((changed = listener), () => undefined),
      },
      { gapMs: 1000, now: () => Date.now() },
    )
    const sent: Result[][] = []
    expect((await hub.subscribe('p', 1, (results) => sent.push(results)))[0]!.title).toBe('v0')
    expect(hub.reads).toBe(1)
    version = 1
    for (let n = 0; n < 20; n++) changed()
    await vi.advanceTimersByTimeAsync(999)
    expect(hub.reads).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(hub.reads).toBe(2)
    expect(sent.map((results) => results[0]!.title)).toEqual(['v1'])
    // The second after that read: an event waits for it, and an unchanged list is not sent.
    changed()
    await vi.advanceTimersByTimeAsync(500)
    expect(hub.reads).toBe(2)
    await vi.advanceTimersByTimeAsync(500)
    expect(hub.reads).toBe(3)
    expect(sent).toHaveLength(1)
    hub.close()
  })
})

describe('git’s answers (src/main/results/times.ts)', () => {
  it('the additions: the newest addition of each file under the Tickets root, by its path below it', () => {
    const out = ['@200', '', 'docs/.scratch/e/evidence/a.png', 'docs/.scratch/e/story.md', '@100', '', 'docs/.scratch/e/evidence/a.png', 'other/x.png', ''].join('\n')
    expect(parseAdded(out, 'docs/.scratch')).toEqual(
      new Map([
        ['e/evidence/a.png', 200_000],
        ['e/story.md', 200_000],
      ]),
    )
  })

  it('the versions of a prototype: each blob with the newest commit that made the file so; a removal is none', () => {
    const blob = (c: string) => c.repeat(40)
    const out = [
      '@300',
      '',
      `:100644 000000 ${blob('b')} ${blob('0')} D\tdocs/product/t/gone.html`,
      `:100644 100644 ${blob('a')} ${blob('c')} M\tdocs/product/t/p.html`,
      '@200',
      '',
      `:100644 100644 ${blob('c')} ${blob('a')} M\tdocs/product/t/p.html`,
      '@100',
      '',
      `:000000 100644 ${blob('0')} ${blob('c')} A\tdocs/product/t/p.html`,
      '',
    ].join('\n')
    expect(parseVersions(out, 'docs/product')).toEqual(
      new Map([
        [
          't/p.html',
          new Map([
            [blob('c'), 300_000],
            [blob('a'), 200_000],
          ]),
        ],
      ]),
    )
  })
})

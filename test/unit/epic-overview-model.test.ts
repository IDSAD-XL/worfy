// The model of the Epic overview (worfy-epic-overview ticket 02, Seam 1 of its spec): the pure function from the
// files of an Epic and the facts of epic-status to the header, the spec's sections and header table, the Waves,
// the Tickets with their results and PRs, the Overview tab and the parts the Epic does not have.
//
// The fixture folders (test/fixtures/epic-overview/) are Epics as they lie under a Tickets root: `full` reads as a
// Project in Full mode (one commit of main, ADR-0107), `silent` as a Workflow folder (ADR-0042), `no-spec` as an Epic
// without spec.md. Their epic-status.json is what the Harness's `epic-status --root <fixture> --json` printed for
// them (`ref` set to main). The Russian lines are the documents of a Project that writes in Russian, as this
// repository does.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { epicOverview, type EpicOverviewInput, type OverviewSource, type TicketFile } from '../../src/shared/workflow/epic-overview'
import { epicStatusSchema, type EpicStatusSnapshot } from '../../src/shared/workflow/types'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'epic-overview')
const SHA = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b'

/** The commit and mtime of each Ticket file of a fixture, by file name; the model picks one by the mode. */
type Times = Record<string, Pick<TicketFile, 'committedAt' | 'mtime'>>

function load(kind: 'full' | 'silent' | 'no-spec', source: OverviewSource, times: Times = {}, title: string | null = null): EpicOverviewInput {
  const status: EpicStatusSnapshot = epicStatusSchema.parse(JSON.parse(readFileSync(join(FIXTURES, kind, 'epic-status.json'), 'utf8')))
  const epic = status.epics[0]!
  const dir = join(FIXTURES, kind, epic.epic)
  const specPath = join(dir, 'spec.md')
  const spec = epic.hasSpec ? readFileSync(specPath, 'utf8') : null
  const ticketFiles = readdirSync(join(dir, 'issues'))
    .filter((name) => name.endsWith('.md'))
    .map((name) => ({ name, text: readFileSync(join(dir, 'issues', name), 'utf8'), ...times[name] }))
  // The title is the workflow model's: the H1 of spec.md as the reader parsed it (src/main/workflow/reader.ts).
  return { source, epic: { ...epic, title }, tickets: status.tickets, spec, ticketFiles }
}

const FULL_TIMES: Times = {
  '01-cart.md': { committedAt: '2026-11-22T10:05:00.000Z', mtime: '2026-12-07T08:00:00.000Z' },
  '02-checkout.md': { committedAt: '2026-11-23T09:35:00.000Z', mtime: '2026-12-06T08:00:00.000Z' },
}
const SILENT_TIMES: Times = {
  '01-schema.md': { committedAt: null, mtime: '2026-12-04T08:00:00.000Z' },
  '02-client.md': { committedAt: null, mtime: '2026-12-03T08:05:00.000Z' },
}

const full = () => epicOverview(load('full', { mode: 'full', sha: SHA }, FULL_TIMES, 'demo-shop: корзина и оплата'))
const silent = () => epicOverview(load('silent', { mode: 'silent' }, SILENT_TIMES, 'demo-sync: sync between the app and the library'))
const ticket = (model: ReturnType<typeof epicOverview>, num: number) => model.tickets.find((each) => each.num === num)!

describe('the header', () => {
  it('names the Epic, its title, Stage, progress, the accepted date and main as the source in Full mode', () => {
    const { header } = full()
    expect(header).toMatchObject({
      name: 'demo-shop',
      title: 'demo-shop: корзина и оплата',
      stage: '/implement',
      progress: { done: 2, total: 5 },
      progressText: '2 of 5',
      acceptedAt: '2026-11-20',
      acceptedLine: 'Spec accepted 2026-11-20',
      sourceLine: 'read from main · 1a2b3c4',
    })
  })

  it('says Workflow folder as the source in Silent mode', () => {
    const { header } = silent()
    expect(header).toMatchObject({
      name: 'demo-sync',
      stage: '/implement',
      progressText: '2 of 4',
      acceptedLine: 'Spec accepted 2026-12-01',
      sourceLine: 'Workflow folder',
    })
  })

  it('names the Project folder when Full mode could not read main', () => {
    expect(epicOverview(load('full', { mode: 'full', sha: null })).header.sourceLine).toBe('read from the Project folder')
  })

  it('has no accepted line for a spec the owner has not accepted', () => {
    const input = load('full', { mode: 'full', sha: SHA })
    const header = epicOverview({ ...input, epic: { ...input.epic, acceptedAt: null } }).header
    expect(header.acceptedAt).toBeNull()
    expect(header.acceptedLine).toBeNull()
  })

  it('reads the Stage as epic-status does: closed when every Ticket is done, /to-tickets before any work', () => {
    const input = load('full', { mode: 'full', sha: SHA })
    const allDone = input.tickets.map((each) => ({ ...each, state: 'done' as const }))
    const allOpen = input.tickets.map((each) => ({ ...each, state: 'open' as const }))
    expect(epicOverview({ ...input, tickets: allDone }).header.stage).toBe('closed')
    expect(epicOverview({ ...input, tickets: allOpen }).header.stage).toBe('/to-tickets')
    expect(epicOverview({ ...input, tickets: [] }).header.stage).toBe('/to-spec')
    expect(epicOverview({ ...input, spec: null, epic: { ...input.epic, hasSpec: false, hasMap: false }, tickets: [] }).header.stage).toBeNull()
  })
})

describe('the spec', () => {
  it('lists the second-level sections for the table of contents, outside code blocks', () => {
    const sections = full().spec!.sections
    expect(sections.map((section) => section.title)).toEqual(['Проблема', 'Решение', 'Волны'])
    expect(sections[0]!.line).toBe(12)
  })

  it('gives the header lines of the spec as a table, continuation lines joined', () => {
    const fields = full().spec!.fields
    expect(fields.map((field) => field.key)).toEqual(['Status', 'Critic', 'Source'])
    expect(fields[0]!.value).toBe('принят владельцем 2026-11-20 из черновика [drafts/demo-shop.md](../drafts/demo-shop.md): «да».')
    expect(fields[2]!.value).toBe('тема demo-shop, заметка `research.md`.')
  })
})

describe('the Waves', () => {
  it('come from the Waves table of the spec; a Ticket outside the table has no Wave', () => {
    const model = full()
    expect(model.waves.from).toBe('plan')
    expect(model.waves.list).toEqual([
      { wave: 1, tickets: [1, 2], done: 2, total: 2 },
      { wave: 2, tickets: [3], done: 0, total: 1 },
      { wave: 3, tickets: [4], done: 0, total: 1 },
      { wave: null, tickets: [5], done: 0, total: 1 },
    ])
    expect(ticket(model, 5).wave).toBeNull()
    expect(model.missing).not.toContain('waves-table')
  })

  it('come from the order of “Blocked by:” without a table, and the missing table is named', () => {
    const model = silent()
    expect(model.waves.from).toBe('blocked-by')
    expect(model.waves.list).toEqual([
      { wave: 1, tickets: [1, 2], done: 2, total: 2 },
      { wave: 2, tickets: [3], done: 0, total: 1 },
      { wave: 3, tickets: [4], done: 0, total: 1 },
    ])
    expect(model.missing).toContain('waves-table')
  })

  it('give the next Ticket: the first open one whose blockers are all done', () => {
    expect(full().overview.next).toBe(3)
    expect(silent().overview.next).toBe(3)
    expect(epicOverview(load('no-spec', { mode: 'silent' })).overview.next).toBeNull()
  })

  it('do not give a merged Ticket whose done mark is in the docs queue as the next one (worfy-polish 325)', () => {
    const input = load('full', { mode: 'full', sha: SHA })
    const tickets = input.tickets.map((each) => (each.num === 3 ? { ...each, donePending: 41 } : each))
    expect(epicOverview({ ...input, tickets }).overview.next).not.toBe(3)
  })
})

describe('the Tickets', () => {
  it('carry the number, title and state', () => {
    expect(ticket(full(), 1)).toMatchObject({ num: 1, slug: 'cart', title: '01: Корзина считает сумму', state: 'done' })
  })

  it('carry the result section up to the next heading of its level, and none where the file has none', () => {
    const model = full()
    expect(ticket(model, 1).result!.text).toBe('Корзина считает сумму с учётом скидки; test-ы в `test/unit/cart.test.ts`.')
    expect(ticket(model, 2).result!.text).toBe('Checkout одной кнопкой.\n\n### Проверки\n\nВторой уровень внутри результата остаётся в нём.')
    // 03 has a result heading only inside a code block; 04 has none at all.
    expect(ticket(model, 3).result).toBeNull()
    expect(ticket(model, 4).result).toBeNull()
  })

  it('read the English result heading as well as the Russian one', () => {
    const model = silent()
    expect(ticket(model, 1).result!.text).toBe('The schema lives in the library; the app imports it.')
    expect(ticket(model, 2).result!.text).toBe('Client and endpoint merged in both repositories.')
  })

  it('date the result by the commit of main in Full mode and by the file mtime in Silent mode', () => {
    expect(ticket(full(), 1).result).toMatchObject({ at: '2026-11-22T10:05:00.000Z', atFrom: 'commit' })
    const sameFilesSilent = epicOverview(load('full', { mode: 'silent' }, FULL_TIMES))
    expect(ticket(sameFilesSilent, 1).result).toMatchObject({ at: '2026-12-07T08:00:00.000Z', atFrom: 'mtime' })
  })

  it('take the branch from the Branch line, otherwise <epic>/<NN>, and the PR from the PR line', () => {
    const model = full()
    expect(ticket(model, 1)).toMatchObject({ branch: 'demo-shop/01', branchFromLine: true, prs: [{ repo: null, number: 12 }] })
    expect(ticket(model, 2)).toMatchObject({ branch: 'demo-shop/02', branchFromLine: false, prs: [{ repo: null, number: 15 }] })
    expect(ticket(model, 3)).toMatchObject({ branch: 'demo-shop/03', prs: [] })
  })

  it('put a bare PR of a one-repository Ticket in its Repo, and keep PR: <repo>#N with its repository', () => {
    const model = silent()
    expect(ticket(model, 1)).toMatchObject({ branch: 'feature/sync-schema', repos: ['lib'], prs: [{ repo: 'lib', number: 3 }] })
    expect(ticket(model, 2)).toMatchObject({
      branch: 'sync-client',
      repos: ['app', 'lib'],
      prs: [
        { repo: 'lib', number: 7 },
        { repo: 'app', number: 9 },
      ],
    })
  })

  it('list the latest results newest first, by the time of the mode', () => {
    expect(full().overview.latestResults).toEqual([2, 1])
    expect(silent().overview.latestResults).toEqual([1, 2])
  })
})

describe('empty parts', () => {
  it('names an Epic without spec.md and its Tickets without results', () => {
    const model = epicOverview(load('no-spec', { mode: 'silent' }))
    expect(model.spec).toBeNull()
    expect(model.missing).toContain('spec')
    expect(model.header).toMatchObject({ title: null, acceptedLine: null, stage: '/implement', progressText: '0 of 2' })
    expect(model.tickets.map((each) => each.result)).toEqual([null, null])
    expect(model.waves.list.map((each) => each.tickets)).toEqual([[1], [2]])
  })

  it('names an Epic without Tickets', () => {
    const input = load('full', { mode: 'full', sha: SHA })
    const model = epicOverview({ ...input, tickets: [], ticketFiles: [] })
    expect(model.missing).toContain('tickets')
    expect(model.waves.list).toEqual([])
    expect(model.overview).toEqual({ next: null, latestResults: [] })
  })
})

describe('a large Epic', () => {
  it('builds the model of 210 Tickets from titles and results, without the full text of a Ticket', () => {
    const COUNT = 210
    const nn = (num: number) => String(num).padStart(2, '0')
    const tickets = Array.from({ length: COUNT }, (_, at) => {
      const num = at + 1
      const blocker = num % 10 === 1 ? null : num - 1
      return {
        epic: 'demo-big',
        num,
        slug: `step-${num}`,
        title: `${nn(num)}: Step ${num}`,
        statusRaw: num <= 100 ? 'done 2026-12-01T00:00Z' : 'open',
        state: num <= 100 ? ('done' as const) : ('open' as const),
        blockedRaw: blocker === null ? '—' : String(blocker),
        blockedNums: blocker === null ? [] : [blocker],
        blockedParsed: true,
      }
    })
    const body = (num: number) => Array.from({ length: 120 }, (_, line) => `BODY-ONLY-${num}-${line} the full text a person opens on demand.`).join('\n')
    const ticketFiles = tickets.map((each) => ({
      name: `${nn(each.num)}-${each.slug}.md`,
      text: `# ${each.title}\n\nStatus: ${each.statusRaw}\n\n## What to build\n\n${body(each.num)}\n\n${each.num <= 100 ? `## Result\n\nRESULT-${each.num}\n` : ''}`,
      committedAt: new Date(Date.UTC(2026, 11, 1, 0, each.num)).toISOString(),
      mtime: null,
    }))
    const model = epicOverview({
      source: { mode: 'full', sha: SHA },
      epic: { epic: 'demo-big', hasSpec: false, hasMap: false, title: null },
      tickets,
      spec: null,
      ticketFiles,
    })
    const text = JSON.stringify(model)
    expect(model.tickets).toHaveLength(COUNT)
    expect(text).not.toContain('BODY-ONLY')
    for (const each of tickets) expect(text).toContain(each.title)
    expect(ticket(model, 100).result!.text).toBe('RESULT-100')
    expect(model.header.progressText).toBe('100 of 210')
    expect(model.overview.latestResults).toEqual([100, 99, 98, 97, 96])
    expect(model.overview.next).toBe(101)
    expect(model.waves.list).toHaveLength(10)
  })
})

describe('the module', () => {
  it('imports neither Node nor Electron, and nothing outside src/shared', () => {
    const file = resolve(import.meta.dirname, '..', '..', 'src', 'shared', 'workflow', 'epic-overview.ts')
    const source = readFileSync(file, 'utf8')
    const specifiers = [...source.matchAll(/\bfrom\s+'([^']+)'|\bimport\s*\(\s*'([^']+)'\s*\)/gu)].map((match) => match[1] ?? match[2]!)
    expect(specifiers.length).toBeGreaterThan(0)
    for (const specifier of specifiers) {
      expect(specifier.startsWith('node:') || specifier === 'electron' || specifier.startsWith('electron/')).toBe(false)
      expect(specifier.startsWith('.'), `${specifier} is a package import`).toBe(true)
      const target = relative(resolve(import.meta.dirname, '..', '..', 'src', 'shared'), resolve(file, '..', specifier))
      expect(target.startsWith('..'), `${specifier} leaves src/shared`).toBe(false)
    }
  })
})

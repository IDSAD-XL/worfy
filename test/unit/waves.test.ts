import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { codeSection } from '../../src/main/workflow/reader'
import { readyWaveNumber, runWaveState } from '../../src/shared/actions/render-template'
import { initialCycle, step } from '../../src/shared/autopilot/cycle'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { epicStatusSchema, type Ticket } from '../../src/shared/workflow/types'
import { filesOverlap, inWork, readyWave, ticketLevels, waveNumbers } from '../../src/shared/workflow/waves'

const FIXTURE = join(import.meta.dirname, '../fixtures/worfy-mvp-epic')

/** A Ticket of epic `e` with the given number, state, blockers and files. */
function ticket(num: number, over: Partial<Ticket> = {}): Ticket {
  return {
    epic: 'e',
    num,
    slug: `t${num}`,
    title: `${num}`,
    statusRaw: 'open',
    state: 'open',
    blockedRaw: null,
    blockedNums: [],
    blockedParsed: true,
    files: [`src/t${num}.ts`],
    filesListed: true,
    fromBranch: null,
    ...over,
  }
}

const blocked = (...nums: number[]): Partial<Ticket> => ({ blockedNums: nums, blockedRaw: nums.join(', ') })

/** The copy of the worfy-mvp epic, every Ticket open, read the way the reader reads it. */
function fixtureTickets(): Ticket[] {
  const snapshot = epicStatusSchema.parse(JSON.parse(readFileSync(join(FIXTURE, 'epic-status.json'), 'utf8')))
  const issues = readdirSync(join(FIXTURE, 'issues'))
  return snapshot.tickets.map((t) => {
    const file = issues.find((name) => name === `${String(t.num).padStart(2, '0')}-${t.slug}.md`)
    if (!file) throw new Error(`no issue file for ${t.num}`)
    const section = codeSection(readFileSync(join(FIXTURE, 'issues', file), 'utf8'))
    return { ...t, files: section.files, filesListed: section.listed, fromBranch: null }
  })
}

/** Ticket number → wave, from the waves table of the fixture spec.md. */
function expectedWaves(): Map<number, number> {
  const spec = readFileSync(join(FIXTURE, 'spec.md'), 'utf8')
  const section = spec.slice(spec.indexOf('## Волны'))
  const table = new Map<number, number>()
  for (const line of section.split('\n')) {
    const match = /^\|\s*(\d+)\s*\|.*\|\s*(\d+)\s*\|\s*$/.exec(line)
    if (match) table.set(Number(match[1]), Number(match[2]))
  }
  return table
}

describe('waves on the copy of the worfy-mvp epic', () => {
  it('reproduces the waves table of spec.md for every Ticket', () => {
    const tickets = fixtureTickets()
    const expected = expectedWaves()
    expect(tickets).toHaveLength(33)
    expect(expected.size).toBe(33)

    const waves = waveNumbers(tickets)
    const actual = new Map(tickets.map((t) => [t.num, waves.get(t.num) ?? null]))
    expect(Object.fromEntries(actual)).toEqual(Object.fromEntries(expected))
  })

  it('keeps every wave of the table free of shared files', () => {
    const tickets = fixtureTickets()
    const waves = waveNumbers(tickets)
    const byWave = new Map<number, string[]>()
    for (const t of tickets) {
      const wave = waves.get(t.num)
      if (wave === undefined) continue
      byWave.set(wave, [...(byWave.get(wave) ?? []), ...t.files])
    }
    for (const files of byWave.values()) expect(new Set(files).size).toBe(files.length)
  })

  it('reads the files of the trail section of a real Ticket', () => {
    const ten = fixtureTickets().find((t) => t.num === 10)
    expect(ten?.files).toEqual([
      'src/main/workflow/reader.ts',
      'src/main/workflow/watch.ts',
      'src/shared/workflow/types.ts',
      'src/shared/workflow/waves.ts',
      'src/shared/workflow/ticket-ref.ts',
      'src/main/ipc/workflow.ts',
      'src/shared/ipc/workflow.ts',
      'test/fixtures/worfy-mvp-epic/',
    ])
  })
})

describe('codeSection', () => {
  it('takes backticked paths from list items of the section only', () => {
    const markdown = [
      '# 07 — title',
      '',
      'Mentions `src/elsewhere.ts` in prose.',
      '',
      '## Где в коде',
      '',
      '- `src/a.ts`, `src/b.ts` — what changes',
      '  * `src/c.ts`',
      '1. `src/d.ts`',
      'Prose with `not/a/list/item.ts`.',
      '',
      '## Итог',
      '- `src/after.ts`',
    ].join('\n')
    expect(codeSection(markdown)).toEqual({ listed: true, files: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'] })
  })

  it('tells a missing section apart from an empty one', () => {
    expect(codeSection('# t\n\n## Что делаем\n- `src/a.ts`\n')).toEqual({ listed: false, files: [] })
    expect(codeSection('# t\n\n## Где в коде\n\nнет файлов\n')).toEqual({ listed: true, files: [] })
  })

  it('ignores a heading inside a fenced code block', () => {
    const markdown = '# t\n\n```md\n## Где в коде\n- `src/fake.ts`\n```\n\n## Где в коде\n- `src/real.ts`\n'
    expect(codeSection(markdown)).toEqual({ listed: true, files: ['src/real.ts'] })
  })

  // The rules of harness/bin/TICKETS.md, "Trail" (audit-2026-12-21 ticket 13).
  const trail = (...lines: string[]): string[] => codeSection(['# t', '', '## Where in code', '', ...lines].join('\n')).files

  it('leaves out a read-only item, drops a line suffix, and takes no code word for a file', () => {
    expect(trail('- Read only: `a/b.ts`', '- `src/x.ts:12` — what changes', '- `ready()` is called there')).toEqual(['src/x.ts'])
  })

  it('drops every form of a line suffix, and a suffix alone names no file', () => {
    expect(trail('- `a/land:12-20`, `src/x.ts:7`, `src/x.ts:9`, `src/y.ts:12,30-31`, `:356`')).toEqual(['a/land', 'src/x.ts', 'src/y.ts'])
  })

  it('drops a line suffix written with a dash, as a text editor or a person puts it (worfy-polish ticket 275)', () => {
    expect(trail('- `src/main/reader.ts:12–20`, `src/b.ts:7,12–20,30-31`, `src/c.ts:3—9`', '- `docs/a–b.md`')).toEqual(['src/main/reader.ts', 'src/b.ts', 'src/c.ts', 'docs/a–b.md'])
  })

  it('takes a span with a space, or with neither a slash nor a dot, for no file; a glob, a folder and a bare file name stay', () => {
    expect(trail('- `pnpm test src/a.ts`, `PR_FIELDS`, `land:12`', '- `test/quarantine/**`, `docs/x/`, `package.json`, `harness/bin/land`')).toEqual([
      'test/quarantine/**',
      'docs/x/',
      'package.json',
      'harness/bin/land',
    ])
  })

  it('leaves out the nested items of a read-only item, past a blank line too, and reads on at its own level', () => {
    expect(
      trail(
        '- `src/before.ts`',
        '- **Read-only (Linked machine):** `src/r1.ts`',
        '  - `src/r2.ts`',
        '',
        '    1. `src/r3.ts`',
        '- `src/after.ts`',
        '  - read only, for the wording: `src/r4.ts`',
        '  - `src/nested.ts`',
        '- Read only: `src/r5.ts`',
        '### Tests',
        '  - `test/a.test.ts`',
      ),
    ).toEqual(['src/before.ts', 'src/after.ts', 'src/nested.ts', 'test/a.test.ts'])
  })

  it('counts the paths of an item that only looks like a read-only one', () => {
    expect(trail('- Read-onlyness: `src/a.ts`', '- `src/b.ts` — read only: the header', '- Read only `src/c.ts`')).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts'])
  })

  it('knows the read-only words of every language the Harness knows', () => {
    const words = (JSON.parse(readFileSync(join(import.meta.dirname, '../../harness/lib/input-words.json'), 'utf8')) as { trailReadOnly: string[] }).trailReadOnly
    expect(words.length).toBeGreaterThan(0)
    for (const word of words) expect(trail(`- ${word}: \`src/r.ts\``, '- `src/x.ts`'), word).toEqual(['src/x.ts'])
  })

  it('a ~~~ line inside a ``` block is text of the block: it does not close it', () => {
    expect(trail('```md', '~~~', '- `src/fake.ts`', '```', '- `src/real.ts`')).toEqual(['src/real.ts'])
  })

  it('a shorter fence, or one with text after it, does not close a block', () => {
    expect(trail('````md', '```', '- `src/fake.ts`', '````', '```', '```ts', '- `src/fake2.ts`', '```', '- `src/real.ts`')).toEqual(['src/real.ts'])
  })
})

describe('ticket levels', () => {
  it('is 0 without blockers and 1 + the highest blocker level otherwise', () => {
    const levels = ticketLevels([ticket(1), ticket(2, blocked(1)), ticket(3, blocked(1, 2)), ticket(4, blocked(1))])
    expect(levels.get(1)).toEqual({ kind: 'level', level: 0 })
    expect(levels.get(2)).toEqual({ kind: 'level', level: 1 })
    expect(levels.get(3)).toEqual({ kind: 'level', level: 2 })
    expect(levels.get(4)).toEqual({ kind: 'level', level: 1 })
  })

  it('marks a cycle instead of looping or picking a level', () => {
    const levels = ticketLevels([ticket(1, blocked(3)), ticket(2, blocked(1)), ticket(3, blocked(2)), ticket(4, blocked(3)), ticket(5)])
    expect(levels.get(1)).toEqual({ kind: 'cycle', cycle: [1, 2, 3] })
    expect(levels.get(2)).toEqual({ kind: 'cycle', cycle: [1, 2, 3] })
    expect(levels.get(3)).toEqual({ kind: 'cycle', cycle: [1, 2, 3] })
    expect(levels.get(4)).toEqual({ kind: 'after-problem', blockers: [3] })
    expect(levels.get(5)).toEqual({ kind: 'level', level: 0 })
  })

  it('marks a self-blocking Ticket as a cycle', () => {
    expect(ticketLevels([ticket(1, blocked(1))]).get(1)).toEqual({ kind: 'cycle', cycle: [1] })
  })

  it('marks an unparsed "Blocked by" and a blocker that is not in the Epic', () => {
    const levels = ticketLevels([
      ticket(1, { blockedParsed: false, blockedRaw: 'Пакет юристу', blockedNums: [] }),
      ticket(2, blocked(9)),
      ticket(3, blocked(1)),
    ])
    expect(levels.get(1)).toEqual({ kind: 'unparsed', raw: 'Пакет юристу' })
    expect(levels.get(2)).toEqual({ kind: 'missing-blocker', missing: [9] })
    expect(levels.get(3)).toEqual({ kind: 'after-problem', blockers: [1] })
  })

  it('marks a Ticket with no "Blocked by" line as unparsed, not as a Ticket without blockers (worfy-polish 169)', () => {
    const levels = ticketLevels([ticket(1, { blockedParsed: false, blockedRaw: null, blockedNums: [] }), ticket(2, blocked(1))])
    expect(levels.get(1)).toEqual({ kind: 'unparsed', raw: null })
    expect(levels.get(2)).toEqual({ kind: 'after-problem', blockers: [1] })
  })

  it('keeps Epics apart: the same number in another Epic is another Ticket', () => {
    const levels = ticketLevels([ticket(1), ticket(2, { ...blocked(1), epic: 'other' })], 'other')
    expect(levels.get(2)).toEqual({ kind: 'missing-blocker', missing: [1] })
  })
})

describe('ready wave', () => {
  it('takes open Tickets whose blockers are all done, in number order', () => {
    const wave = readyWave([
      ticket(3, blocked(1)),
      ticket(1, { state: 'done', statusRaw: 'done' }),
      ticket(2, blocked(4)),
      ticket(4),
      ticket(5, { state: 'blocked', statusRaw: 'blocked' }),
    ])
    expect(wave.ready.map((r) => r.num)).toEqual([3, 4])
    expect(wave.waiting).toContainEqual({ num: 2, reason: { kind: 'blockers', blockers: [4] } })
  })

  it('leaves out a Ticket that shares a file with a Ticket already taken into the wave', () => {
    const wave = readyWave([ticket(1, { files: ['src/a.ts', 'src/b.ts'] }), ticket(2, { files: ['src/b.ts'] }), ticket(3, { files: ['src/c.ts'] })])
    expect(wave.ready.map((r) => r.num)).toEqual([1, 3])
    expect(wave.waiting).toContainEqual({ num: 2, reason: { kind: 'files', files: ['src/b.ts'], heldBy: [1] } })
  })

  it('leaves out an open Ticket whose file is held by a Ticket in work', () => {
    const wave = readyWave([
      ticket(1, { state: 'work', statusRaw: 'claimed', files: ['src/shared.ts'] }),
      ticket(2, { files: ['src/shared.ts', 'src/own.ts'] }),
      ticket(3, { files: ['src/free.ts'] }),
    ])
    expect(wave.ready.map((r) => r.num)).toEqual([3])
    expect(wave.waiting).toContainEqual({ num: 2, reason: { kind: 'files', files: ['src/shared.ts'], heldBy: [1] } })
  })

  it('holds the files of a Ticket claimed only in a worktree branch', () => {
    const wave = readyWave([
      ticket(1, { state: 'work', statusRaw: 'claimed — 2026-10-05', fromBranch: 'e/01', files: ['src/x.ts'] }),
      ticket(2, { files: ['src/x.ts'] }),
    ])
    expect(wave.ready).toEqual([])
  })

  it('does not take a Ticket whose worktree branch could not be read, and holds its files (worfy-polish 67)', () => {
    const wave = readyWave([ticket(1, { unreadBranch: 'e/01', files: ['src/x.ts'] }), ticket(2, { files: ['src/x.ts'] }), ticket(3, blocked(1))])
    expect(wave.ready).toEqual([])
    expect(wave.waiting).toEqual([
      { num: 2, reason: { kind: 'files', files: ['src/x.ts'], heldBy: [1] } },
      { num: 3, reason: { kind: 'blockers', blockers: [1] } },
    ])
    // A blocked Ticket stays as it was: the mark does not make it skipped or not.
    expect(readyWave([ticket(1, { state: 'blocked', statusRaw: 'blocked', unreadBranch: 'e/01' })]).skipped).toEqual([{ num: 1, state: 'blocked' }])
  })

  it('treats a directory entry as holding every file under it', () => {
    const wave = readyWave([ticket(1, { files: ['test/fixtures/epic/'] }), ticket(2, { files: ['test/fixtures/epic/spec.md'] })])
    expect(wave.ready.map((r) => r.num)).toEqual([1])
  })

  it('treats a directory entry as holding every file under it when the higher-numbered Ticket lists the folder', () => {
    // readyWave asks filesOverlap(candidate file, held file): here the folder is on the candidate's side.
    const wave = readyWave([ticket(1, { files: ['src/x.ts'] }), ticket(2, { files: ['src/'] })])
    expect(wave.ready.map((r) => r.num)).toEqual([1])
    expect(wave.waiting).toEqual([{ num: 2, reason: { kind: 'files', files: ['src/'], heldBy: [1] } }])
  })

  it('filesOverlap: a folder holds a file under it whichever side it is on, and not a file beside it', () => {
    expect(filesOverlap('src/', 'src/x.ts')).toBe(true)
    expect(filesOverlap('src/x.ts', 'src/')).toBe(true)
    expect(filesOverlap('src/', 'srcx/y.ts')).toBe(false)
    expect(filesOverlap('srcx/y.ts', 'src/')).toBe(false)
  })

  /** filesOverlap asked both ways: the answer does not depend on the side. */
  const overlap = (a: string, b: string): boolean => {
    const answer = filesOverlap(a, b)
    expect(filesOverlap(b, a), `${b} against ${a}`).toBe(answer)
    return answer
  }

  it.each([
    ['test/quarantine/**', 'test/quarantine/a.ts'],
    ['src/*.ts', 'src/a.ts'],
    // A tail of /* or /** is the whole folder.
    ['src/main/*', 'src/main/agent/run.ts'],
    ['src/main/**', 'src/main/'],
    ['src/main/**', 'src/main/agent/'],
    ['src/', 'src/*.ts'],
    // Several folders, or none, in the place of **.
    ['src/**/*.css', 'src/renderer/canvas/a.css'],
    ['src/**/*.css', 'src/a.css'],
    ['harness/skills/*/SKILL.md', 'harness/skills/tdd/SKILL.md'],
    ['test/a?.ts', 'test/ab.ts'],
    // A list in braces, also nested and with a slash.
    ['docs/{link,canvas}.md', 'docs/canvas.md'],
    ['src/{main/{a,b},shared}/x.ts', 'src/main/b/x.ts'],
    // Two globs that some file could both match.
    ['src/a*.ts', 'src/*b.ts'],
    ['src/*/x.ts', 'src/main/*.ts'],
    ['src/{a,b}.ts', 'src/{b,c}.ts'],
    // In doubt: a class, a range and an optional group are read as anything.
    ['src/[ab].ts', 'src/a.ts'],
    ['src/{1..3}.ts', 'src/2.ts'],
    ['test/link.test.ts(x)', 'test/link.test.tsx'],
    ['src/@(a|b).ts', 'src/a.ts'],
    // A group with a slash in it crosses folders (worfy-polish ticket 275), also beside other text and as braces without a list.
    ['src/@(main/a|b).ts', 'src/main/a.ts'],
    ['src/@(main/a|b).ts', 'src/b.ts'],
    ['src/x@(/main|y)/a.ts', 'src/x/main/a.ts'],
    ['src/{main/a}.ts', 'src/main/a.ts'],
    // A group in a group.
    ['src/@(a|@(b|c)).ts', 'src/c.ts'],
    ['src/@(a|+(b|@(c|d))).ts', 'src/bd.ts'],
    ['src/@(a|@(main/b|c)).ts', 'src/main/b.ts'],
    // A path from the root of the repository, written with ./
    ['./src/a.ts', 'src/a.ts'],
    ['././src/a.ts', './src/a.ts'],
    ['src/./a.ts', 'src/a.ts'],
    ['./src/', 'src/a.ts'],
    ['./src/*.ts', 'src/a.ts'],
    ['./', 'src/a.ts'],
    ['./', 'src/*.ts'],
  ])('filesOverlap: %s and %s share a file', (a, b) => {
    expect(overlap(a, b)).toBe(true)
  })

  it.each([
    ['test/quarantine/**', 'test/quarantine-notes.md'],
    ['src/main/*', 'src/mainly/a.ts'],
    ['src/*.ts', 'src/main/a.ts'],
    ['src/*.ts', 'src/a.tsx'],
    ['src/*.ts', 'src/a_ts'],
    ['src/**/index.ts', 'src/main/myindex.ts'],
    ['harness/skills/*/SKILL.md', 'harness/skills/tdd/more/SKILL.md'],
    ['test/a?.ts', 'test/a.ts'],
    ['docs/{link,canvas}.md', 'docs/links.md'],
    ['src/a*.ts', 'src/b*.ts'],
    ['src/{a,b}.ts', 'src/{c,d}.ts'],
    ['src/*.ts', 'src/*.css'],
    // What stands around a group still counts.
    ['src/@(main/a|b)/x.ts', 'src/main/a/y.ts'],
    ['src/@(a|@(b|c)).ts', 'src/c.css'],
    ['src/@(a|@(b|c)).ts', 'src/main/c.ts'],
    ['./src/a.ts', 'src/b.ts'],
    ['../src/a.ts', 'src/a.ts'],
    ['.src/a.ts', 'src/a.ts'],
  ])('filesOverlap: %s and %s share none', (a, b) => {
    expect(overlap(a, b)).toBe(false)
  })

  it('filesOverlap: a glob with more lists than are worth writing out counts as any file', () => {
    expect(overlap(`src/${'{a,b}'.repeat(40)}.ts`, 'src/x.md')).toBe(true)
  })

  it('leaves out a Ticket whose file a glob of a Ticket in work holds', () => {
    const wave = readyWave([ticket(1, { state: 'work', statusRaw: 'claimed', files: ['test/quarantine/**'] }), ticket(2, { files: ['test/quarantine/a.json', 'src/a.ts'] }), ticket(3, { files: ['src/b.ts'] })])
    expect(wave.ready.map((r) => r.num)).toEqual([3])
    expect(wave.waiting).toEqual([{ num: 2, reason: { kind: 'files', files: ['test/quarantine/a.json'], heldBy: [1] } }])
  })

  it('two Tickets that write one file in two ways do not go into one Wave (worfy-polish ticket 275)', () => {
    const wave = readyWave([ticket(1, { files: ['src/@(main/a|b).ts'] }), ticket(2, { files: ['./src/main/a.ts'] }), ticket(3, { files: ['test/c.ts'] })])
    expect(wave.ready.map((r) => r.num)).toEqual([1, 3])
    expect(wave.waiting).toEqual([{ num: 2, reason: { kind: 'files', files: ['./src/main/a.ts'], heldBy: [1] } }])
  })

  it('takes a Ticket without a trail section and marks it', () => {
    const wave = readyWave([ticket(1, { files: [], filesListed: false }), ticket(2)])
    expect(wave.ready).toEqual([
      { num: 1, filesNotListed: true },
      { num: 2, filesNotListed: false },
    ])
  })

  it('reports a cycle, an unparsed blocker and a missing blocker as reasons, without throwing', () => {
    const wave = readyWave([
      ticket(1, blocked(2)),
      ticket(2, blocked(1)),
      ticket(3, { blockedParsed: false, blockedRaw: '???', blockedNums: [] }),
      ticket(4, blocked(42)),
      ticket(5),
    ])
    expect(wave.ready.map((r) => r.num)).toEqual([5])
    expect(wave.waiting).toEqual([
      { num: 1, reason: { kind: 'cycle', cycle: [1, 2] } },
      { num: 2, reason: { kind: 'cycle', cycle: [1, 2] } },
      { num: 3, reason: { kind: 'unparsed', raw: '???' } },
      { num: 4, reason: { kind: 'missing-blocker', missing: [42] } },
    ])
  })

  it('keeps a Ticket with no "Blocked by" line out of the Wave, open or blocked, as the Harness does (worfy-polish 169)', () => {
    const noLine = { blockedParsed: false, blockedRaw: null, blockedNums: [] }
    const wave = readyWave([ticket(1, noLine), ticket(2, { ...noLine, state: 'blocked', statusRaw: 'blocked' }), ticket(3)])
    expect(wave.ready.map((r) => r.num)).toEqual([3])
    expect(wave.waiting).toEqual([{ num: 1, reason: { kind: 'unparsed', raw: null } }])
    expect(wave.skipped).toEqual([])
    expect(Object.fromEntries(waveNumbers([ticket(1, noLine), ticket(3)]))).toEqual({ 3: 1 })
  })

  it('lists as skipped the blocked and status-less Tickets whose blockers are all done, and nothing in work or done (ticket 30)', () => {
    const wave = readyWave([
      ticket(1, { state: 'done', statusRaw: 'done' }),
      ticket(2, { ...blocked(1), state: 'blocked', statusRaw: 'blocked — rejected' }),
      ticket(3, { state: 'none', statusRaw: null }),
      ticket(4, { ...blocked(5), state: 'blocked', statusRaw: 'blocked' }),
      ticket(5),
      ticket(6, { state: 'work', statusRaw: 'claimed' }),
      ticket(7, { ...blocked(1), state: 'done', statusRaw: 'done' }),
      ticket(8, { state: 'blocked', statusRaw: 'blocked', blockedParsed: false, blockedRaw: '???', blockedNums: [] }),
    ])
    expect(wave.ready.map((r) => r.num)).toEqual([5])
    // 4 waits for 5, 8 has a "Blocked by" that is not a list: neither is skipped for its state alone.
    expect(wave.skipped).toEqual([
      { num: 2, state: 'blocked' },
      { num: 3, state: 'none' },
    ])
  })

  it('has no skipped Tickets when every Ticket not done is open', () => {
    expect(readyWave([ticket(1), ticket(2, blocked(1))]).skipped).toEqual([])
  })

  describe('a blocker done only in its worktree branch, not yet merged', () => {
    const doneInBranch = (num: number, over: Partial<Ticket> = {}) => ticket(num, { state: 'done', statusRaw: 'done', fromBranch: `e/0${num}`, ...over })

    it('does not close the blocker: the dependant waits for it, as for a blocker not done', () => {
      const wave = readyWave([doneInBranch(1), ticket(2, blocked(1))])
      expect(wave.ready).toEqual([])
      expect(wave.waiting).toEqual([{ num: 2, reason: { kind: 'blockers', blockers: [1] } }])
    })

    it('closes the same blocker once its done comes from the checkout', () => {
      const wave = readyWave([doneInBranch(1, { fromBranch: null }), ticket(2, blocked(1))])
      expect(wave.ready.map((r) => r.num)).toEqual([2])
      expect(wave.waiting).toEqual([])
    })

    it('checks every blocker, not only the first one', () => {
      const wave = readyWave([ticket(1, { state: 'done', statusRaw: 'done' }), doneInBranch(2), ticket(3, blocked(1, 2))])
      expect(wave.waiting).toEqual([{ num: 3, reason: { kind: 'blockers', blockers: [2] } }])
    })

    it('holds its files: a Ticket sharing a file waits for it by files', () => {
      const wave = readyWave([doneInBranch(1, { files: ['src/shared.ts'] }), ticket(2, { files: ['src/shared.ts', 'src/own.ts'] }), ticket(3, { files: ['src/free.ts'] })])
      expect(wave.ready.map((r) => r.num)).toEqual([3])
      expect(wave.waiting).toEqual([{ num: 2, reason: { kind: 'files', files: ['src/shared.ts'], heldBy: [1] } }])
    })

    it('does not hold the files of a Ticket done in the checkout', () => {
      const wave = readyWave([ticket(1, { state: 'done', statusRaw: 'done', files: ['src/shared.ts'] }), ticket(2, { files: ['src/shared.ts'] })])
      expect(wave.ready.map((r) => r.num)).toEqual([2])
      expect(wave.waiting).toEqual([])
    })

    it('does not list as skipped a blocked Ticket whose only blocker is done in a branch', () => {
      const wave = readyWave([doneInBranch(1), ticket(2, { ...blocked(1), state: 'blocked', statusRaw: 'blocked' })])
      expect(wave.skipped).toEqual([])
    })

    it('reads a Ticket without the fromBranch field as one from the checkout', () => {
      const one: Omit<Ticket, 'fromBranch'> & { fromBranch?: string | null } = ticket(1, { state: 'done', statusRaw: 'done', files: ['src/shared.ts'] })
      delete one.fromBranch
      expect('fromBranch' in one).toBe(false)
      const wave = readyWave([one, ticket(2, blocked(1)), ticket(3, { files: ['src/shared.ts'] })])
      expect(wave.ready.map((r) => r.num)).toEqual([2, 3])
    })

    it('is not named by "Run wave" nor started by Autopilot', () => {
      const tickets = [doneInBranch(1), ticket(2, blocked(1)), ticket(3)]
      expect(runWaveState({ epic: 'e', tickets, template: DEFAULT_ACTION_TEMPLATES.runWave, branch: 'main' })).toMatchObject({ enabled: true, tickets: [3] })
      expect(runWaveState({ epic: 'e', tickets: tickets.slice(0, 2), template: DEFAULT_ACTION_TEMPLATES.runWave, branch: 'main' })).toEqual({ enabled: false, reason: 'No ready wave' })
      expect(step(initialCycle('e'), { type: 'start', tickets: tickets.slice(0, 2) }).effects).toEqual([{ kind: 'stopped', reason: 'no-ready-wave' }])
      const merged = [doneInBranch(1, { fromBranch: null }), ticket(2, blocked(1))]
      expect(step(initialCycle('e'), { type: 'start', tickets: merged }).effects).toEqual([{ kind: 'send-wave' }])
    })
  })
  // worfy-dev-speed 04: `land` queues the `ticket done` of a merged PR; until the flush the checkout says claimed.
  describe('a blocker merged with its done mark in the docs queue (donePending)', () => {
    const pending = (num: number, over: Partial<Ticket> = {}) => ticket(num, { state: 'work', statusRaw: 'claimed', donePending: 40 + num, ...over })

    it('closes the blocker and holds no files: its code is in the main branch', () => {
      const wave = readyWave([pending(1, { files: ['src/shared.ts'] }), ticket(2, blocked(1)), ticket(3, { files: ['src/shared.ts'] })])
      expect(wave.ready.map((r) => r.num)).toEqual([2, 3])
      expect(wave.waiting).toEqual([])
    })

    it('lists a blocked Ticket behind it as skipped, as behind a done one', () => {
      expect(readyWave([pending(1), ticket(2, { ...blocked(1), state: 'blocked', statusRaw: 'blocked' })]).skipped).toEqual([{ num: 2, state: 'blocked' }])
    })

    // The claim never reached main (worfy-polish 325): the checkout still says open, blocked or nothing.
    for (const state of ['open', 'blocked', 'none'] as const) {
      const merged = (over: Partial<Ticket> = {}) => pending(1, { state, statusRaw: state === 'none' ? null : state, ...over })

      it(`${state}: merged already, it is in no list of the Wave and holds no files`, () => {
        expect(readyWave([merged()])).toEqual({ ready: [], waiting: [], skipped: [] })
        expect(readyWave([merged()], 'e', [1])).toEqual({ ready: [], waiting: [], skipped: [] })
        expect(readyWave([merged(blocked(3)), ticket(3)])).toEqual({ ready: [{ num: 3, filesNotListed: false }], waiting: [], skipped: [] })
        expect(readyWave([merged({ files: ['src/shared.ts'] }), ticket(2, { files: ['src/shared.ts'] })])).toMatchObject({ ready: [{ num: 2 }], waiting: [] })
        expect(Object.fromEntries(waveNumbers([merged(), ticket(2, blocked(1))]))).toEqual({ 2: 1 })
        expect(readyWave([merged({ donePending: null })])).not.toEqual({ ready: [], waiting: [], skipped: [] })
      })
    }

    it('its worktree branch that cannot be read, or that holds the done, keeps it neither in work nor its files held', () => {
      for (const over of [{ state: 'open', unreadBranch: 'e/01' }, { state: 'done', fromBranch: 'e/01' }] as Partial<Ticket>[]) {
        const merged = pending(1, { ...over, files: ['src/shared.ts'] })
        expect(inWork(merged)).toBe(false)
        expect(readyWave([merged, ticket(2, { files: ['src/shared.ts'] })])).toMatchObject({ ready: [{ num: 2 }], waiting: [] })
      }
    })

    it('is not named by "Run wave", nor taken again by a resumed run, and its Epic has no Wave left', () => {
      const merged = pending(1, { state: 'open', statusRaw: 'open' })
      const run = (tickets: Ticket[]) => runWaveState({ epic: 'e', tickets, template: DEFAULT_ACTION_TEMPLATES.runWave, branch: 'main', resumable: [1] })
      expect(run([merged])).toEqual({ enabled: false, reason: 'No ready wave' })
      expect(run([{ ...merged, unreadBranch: 'e/01' }])).toEqual({ enabled: false, reason: 'No ready wave' })
      expect(run([merged, ticket(2)])).toMatchObject({ enabled: true, tickets: [2] })
      expect(step(initialCycle('e'), { type: 'start', tickets: [merged] }).effects).toEqual([{ kind: 'stopped', reason: 'no-ready-wave' }])
    })

    it('counts in the plan as any other Ticket: its dependant keeps the number of the Waves table', () => {
      const tickets = (donePending: number | null) => [pending(1, { state: 'done', statusRaw: 'done', donePending }), ticket(2, blocked(1))]
      expect(readyWaveNumber(tickets(null), 'e')).toBe(2)
      expect(readyWaveNumber(tickets(41), 'e')).toBe(2)
    })

    it('a claimed Ticket without the mark still blocks', () => {
      expect(readyWave([pending(1, { donePending: null }), ticket(2, blocked(1))]).waiting).toEqual([{ num: 2, reason: { kind: 'blockers', blockers: [1] } }])
    })
  })
})

describe('wave numbers', () => {
  it('repeats the ready-wave step until nothing is left, done Tickets get no number', () => {
    const waves = waveNumbers([
      ticket(1, { state: 'done', statusRaw: 'done' }),
      ticket(2, blocked(1)),
      ticket(3, { ...blocked(2), files: ['src/t2.ts'] }),
      ticket(4, { files: ['src/t2.ts'] }),
      ticket(5, blocked(3)),
    ])
    // 4 shares src/t2.ts with 2 and then with 3, which comes first by number in wave 2.
    expect(Object.fromEntries(waves)).toEqual({ 2: 1, 3: 2, 4: 3, 5: 3 })
  })

  it('leaves a Ticket in work out of the numbering but lets dependants follow it', () => {
    const waves = waveNumbers([ticket(1, { state: 'work', statusRaw: 'claimed' }), ticket(2, blocked(1)), ticket(3)])
    expect(Object.fromEntries(waves)).toEqual({ 3: 1, 2: 2 })
  })

  it('numbers the dependants of a Ticket done only in a branch after it, as after a Ticket in work', () => {
    const waves = waveNumbers([
      ticket(1, { state: 'done', statusRaw: 'done', fromBranch: 'e/01' }),
      ticket(2, blocked(1)),
      ticket(3),
      ticket(4, { files: ['src/t1.ts'] }),
    ])
    // 2 waits for the merge of 1, 4 for its file; 1 itself gets no number, like a Ticket in work.
    expect(Object.fromEntries(waves)).toEqual({ 3: 1, 2: 2, 4: 2 })
    expect(Object.fromEntries(waveNumbers([ticket(1, { state: 'done', statusRaw: 'done', fromBranch: 'e/01' }), ticket(2, blocked(1))]))).toEqual({ 2: 1 })
  })

  it('does not spend a number on a round where only Tickets in work move', () => {
    // 2 shares src/t1.ts with 1, which is in work: nothing is ready now, so 2 is the first wave.
    const waves = waveNumbers([ticket(1, { state: 'work', statusRaw: 'claimed' }), ticket(2, { files: ['src/t1.ts'] })])
    expect(Object.fromEntries(waves)).toEqual({ 2: 1 })
  })

  it('numbers the dependant of a Ticket merged with its done mark in the docs queue as after a done one (worfy-dev-speed 04)', () => {
    const pending = ticket(1, { state: 'work', statusRaw: 'claimed', donePending: 41 })
    expect(Object.fromEntries(waveNumbers([pending, ticket(2, blocked(1))]))).toEqual({ 2: 1 })
    expect(Object.fromEntries(waveNumbers([pending, ticket(2, blocked(1)), ticket(3, blocked(2))]))).toEqual({ 2: 1, 3: 2 })
  })

  it('gives no number to Tickets behind a cycle or an unparsed blocker', () => {
    const waves = waveNumbers([ticket(1, blocked(2)), ticket(2, blocked(1)), ticket(3, blocked(1)), ticket(4)])
    expect(Object.fromEntries(waves)).toEqual({ 4: 1 })
  })
})

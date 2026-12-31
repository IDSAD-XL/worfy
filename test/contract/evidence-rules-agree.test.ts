// The rules of Evidence lines exist twice: in the Harness (harness/lib/evidence.cjs, used by `ticket evidence` and
// the warning of `ticket done`) and in worfy (src/shared/workflow/evidence.ts, read into the workflow model for the
// Ticket card and its matrix). A Ticket must read the same in both: the same items, the same Evidence lines, the
// same states and reasons. Both copies read the shared fixtures of the Harness here and must give the same answer,
// as the two copies of the Pipeline rules do (test/contract/pipeline-rules-agree.test.ts).
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { itemTextHash } from '../../src/main/acceptance/sent-store'
import { mapSections } from '../../src/main/product/topic'
import { firstHeading } from '../../src/main/workflow/reader'
import { adrNumbers } from '../../src/shared/workflow/epic-materials'
import { linesWithFences } from '../../src/shared/workflow/epic-overview'
import { codeLines, contactSheetOf, COPIES, evidenceItems, KINDS, parseEvidenceLine, PLATFORMS, VERDICTS, VIDEO_EXTENSIONS } from '../../src/shared/workflow/evidence'

interface HarnessItem {
  index: number
  text: string
  checked: boolean
  manual: boolean
  needs: { platform: string; copy: string | null } | null
  evidence: { kind: string; verdict: string; ref: string; platform: string; copy: string; sha: string; scrub: string | null; line: number }[]
  errors: string[]
  line: number
  end: number
  check?: string
}

interface HarnessEvidenceRules {
  KINDS: string[]
  VERDICTS: string[]
  PLATFORMS: string[]
  COPIES: string[]
  VIDEO_EXTENSIONS: string[]
  contactSheetOf: (clip: string) => string
  parseEvidenceLine: (text: string) => { fields: Record<string, unknown> } | { error: string }
  parseDoneSection: (markdown: string, headings?: { doneSection?: string; manualMark?: string }) => HarnessItem[]
  itemState: (item: HarnessItem) => { state: string; reason?: string }
  itemTextHash: (text: string) => string
}

const harness = createRequire(join(process.cwd(), 'package.json'))('./harness/lib/evidence.cjs') as HarnessEvidenceRules

const FIXTURES = join(process.cwd(), 'harness', 'bin', 'tests', 'fixtures', 'evidence')

interface GrammarCase {
  text: string
  fields?: Record<string, unknown>
  error?: boolean
}

const grammar = (JSON.parse(readFileSync(join(FIXTURES, 'grammar.json'), 'utf8')) as { cases: GrammarCase[] }).cases

/** Every fixture Ticket of the Harness: `<language>/<file>.md`. */
const tickets = readdirSync(FIXTURES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((folder) =>
    readdirSync(join(FIXTURES, folder.name))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `${folder.name}/${name}`),
  )
  .sort()

/** The Harness's reading of a Ticket, in the shape of worfy's items. */
function harnessItems(markdown: string, headings?: { doneSection?: string; manualMark?: string }): unknown[] {
  return harness.parseDoneSection(markdown, headings).map((item) => {
    const state = harness.itemState(item)
    return {
      index: item.index,
      text: item.text,
      checked: item.checked,
      manual: item.manual,
      needs: item.needs,
      evidence: item.evidence,
      errors: item.errors,
      line: item.line,
      ...(item.check === undefined ? {} : { check: item.check }),
      state: state.state,
      reason: state.reason ?? null,
    }
  })
}

describe('the Evidence rules of the Harness and of worfy agree', () => {
  it('have the same catalogues of kinds, verdicts, platforms and copies', () => {
    expect([...KINDS]).toEqual(harness.KINDS)
    expect([...VERDICTS]).toEqual(harness.VERDICTS)
    expect([...PLATFORMS]).toEqual(harness.PLATFORMS)
    expect([...COPIES]).toEqual(harness.COPIES)
  })

  it('both know the kind video, and give a manual item without a proof the same reason', () => {
    expect(KINDS).toContain('video')
    expect(harness.KINDS).toContain('video')
    const markdown = ['## Done when', '', '- [ ] (manual) The card moves.', '  - evidence: test-run pass · `pnpm test` exit 0 · mac dev · abcdef1', ''].join('\n')
    const reason = 'manual item needs owner-check, screenshot or video'
    expect(evidenceItems(markdown).map((item) => item.reason)).toEqual([reason])
    expect(harnessItems(markdown)).toMatchObject([{ reason }])
  })

  it('name the same clips and the same contact sheet of a clip', () => {
    expect([...VIDEO_EXTENSIONS]).toEqual(harness.VIDEO_EXTENSIONS)
    for (const clip of ['../evidence/11-drag.webm', '../evidence/11-UP.WEBM', 'x.mp4', '..\\evidence\\a.b.webm', 'no-extension', '../ev.d/clip']) {
      expect(contactSheetOf(clip), clip).toBe(harness.contactSheetOf(clip))
    }
    expect(contactSheetOf('../evidence/11-UP.WEBM')).toBe('../evidence/11-UP.sheet.png')
    expect(contactSheetOf('../ev.d/clip')).toBe('../ev.d/clip.sheet.png')
  })

  it('the shared fixtures are there: the grammar cases and Tickets in both languages', () => {
    expect(grammar.length).toBeGreaterThanOrEqual(20)
    expect(tickets.some((name) => name.startsWith('en/'))).toBe(true)
    expect(tickets.some((name) => name.startsWith('ru/'))).toBe(true)
  })

  it.each(grammar.map((one) => [one.text, one] as const))('read the Evidence line "%s" the same way', (text, one) => {
    const ours = parseEvidenceLine(text)
    const theirs = harness.parseEvidenceLine(text)
    expect(ours).toEqual(theirs)
    // The fixture's own answer, so both copies cannot agree on a wrong one.
    if (one.error) expect(ours).toHaveProperty('error')
    else expect(ours).toEqual({ fields: one.fields })
  })

  it.each(tickets)('read the items, Evidence lines, states and reasons of the fixture Ticket %s the same way', (name) => {
    const markdown = readFileSync(join(FIXTURES, name), 'utf8')
    const ours = evidenceItems(markdown)
    expect(ours).toEqual(harnessItems(markdown))
    expect(ours.length).toBeGreaterThan(0)
  })

  // A Profile may name the old Russian mark (worfy's own does); `(manual)` is a manual item then too.
  it.each(tickets)('read the fixture Ticket %s the same way when the Profile names the old Russian mark', (name) => {
    const markdown = readFileSync(join(FIXTURES, name), 'utf8')
    const headings = { doneSection: '## Готово, когда', manualMark: 'вручную' }
    expect(evidenceItems(markdown, headings)).toEqual(harnessItems(markdown, headings))
  })

  it('both read the default mark, the old Russian one and the default with a note as manual items, by either Profile mark', () => {
    const markdown = readFileSync(join(FIXTURES, 'ru', '03-manual-marks.md'), 'utf8')
    const expected = [
      { manual: true, state: 'not-verified' },
      { manual: true, state: 'not-verified' },
      { manual: true, state: 'verified' },
      { manual: false, state: 'verified' },
    ]
    for (const headings of [undefined, { doneSection: '## Готово, когда', manualMark: 'вручную' }]) {
      const ours = evidenceItems(markdown, headings)
      expect(ours).toEqual(harnessItems(markdown, headings))
      expect(ours).toMatchObject(expected)
    }
  })

  // worfy-guided-acceptance ticket 02: the line that names the item's Check recipe. A wrong one is `check-recipe`'s to
  // tell: as an unreadable line it would take the proof from an item that has one.
  it('both read the check line of an item: the first that names a recipe, and no other', () => {
    const markdown = readFileSync(join(FIXTURES, 'en', '02-check-lines.md'), 'utf8')
    const ours = evidenceItems(markdown)
    expect(ours).toStrictEqual(harnessItems(markdown))
    expect(ours.map((item) => item.check)).toEqual(['../checks/02-1.json', '../checks/02-2.json', '../checks/02-3.json', '../checks/02-4.json', undefined, '../checks/02-6.json', undefined])
    expect(ours.map((item) => 'check' in item)).toEqual([true, true, true, true, false, true, false])
    expect(ours.map((item) => item.errors)).toEqual(ours.map(() => []))
    expect(ours.map((item) => item.state)).toEqual(['not-verified', 'verified', 'failed', 'verified', 'verified', 'not-verified', 'not-verified'])
  })

  it('a check line changes no text, hash, state or number of an item', () => {
    const markdown = readFileSync(join(FIXTURES, 'en', '02-check-lines.md'), 'utf8')
    const without = markdown.replace(/^[ \t]*- check:.*\n/gmu, '')
    expect(without).not.toContain('- check:')
    // The lines of the file move up, so the numbers of the lines are left out.
    const plain = (text: string): unknown[] =>
      evidenceItems(text).map(({ check: _check, line: _line, evidence, ...item }) => ({ ...item, hash: itemTextHash(item.text), evidence: evidence.map(({ line: _at, ...fact }) => fact) }))
    expect(plain(markdown)).toEqual(plain(without))
    expect(evidenceItems(markdown)[0]!.text).toBe('(manual) The page reads well in both themes, its text goes on on a continuation line.')
  })

  it('the Harness counts a check line, a wrong one too, to the block of the item: `ticket evidence` writes after it', () => {
    const markdown = readFileSync(join(FIXTURES, 'en', '02-check-lines.md'), 'utf8')
    const lines = markdown.split('\n')
    const items = harness.parseDoneSection(markdown)
    expect(lines[items[0]!.end - 1]).toBe('  - check: ../checks/02-1.json')
    expect(harness.parseDoneSection('## Done when\n\n- [ ] One\n  - check: nothing\n')[0]!.end).toBe(4)
  })

  // The app sends the hash of the item the owner decided on, and the skill owner-check compares it with its own.
  it('give the same hash of an item: of every fixture Ticket, with other line ends, wrapped over two lines, ticked or not', () => {
    const one = '- [ ] (вручную) Панель → список **целиком**'
    const forms = [one, one.replace('[ ]', '[x]'), one.replace(' список', '\n      список'), one.replace(' **', '  \r\n   **')]
    for (const form of forms) {
      const markdown = `## Готово, когда\n\n${form}\n`
      expect(evidenceItems(markdown).map((item) => itemTextHash(item.text)), form).toEqual(['fb8fe79099968323'])
      expect(harness.parseDoneSection(markdown).map((item) => harness.itemTextHash(item.text)), form).toEqual(['fb8fe79099968323'])
    }
    // A letter written as two code points (U+0438 U+0306) and as one (U+0439), escaped so that no editor joins them: both
    // sides hash the text as it is, neither joins the letter first.
    for (const [text, hash] of [
      ['(вручную) Настро\u0438\u0306ки', '739814fabe7147d9'],
      ['(вручную) Настро\u0439ки', '2b32059596e65aaa'],
    ] as const) {
      expect([itemTextHash(text), harness.itemTextHash(text)], JSON.stringify(text)).toEqual([hash, hash])
    }
    for (const name of tickets) {
      const markdown = readFileSync(join(FIXTURES, name), 'utf8')
      expect(evidenceItems(markdown).map((item) => itemTextHash(item.text)), name).toEqual(harness.parseDoneSection(markdown).map((item) => harness.itemTextHash(item.text)))
    }
  })

  it('give the same answer for the same Ticket with Windows line ends', () => {
    for (const name of tickets) {
      const markdown = readFileSync(join(FIXTURES, name), 'utf8').replace(/\n/g, '\r\n')
      expect(evidenceItems(markdown), name).toEqual(harnessItems(markdown))
    }
  })

  // The rule of a code block is the Harness's code-fence.cjs; worfy's readers of a Ticket, a spec and a map keep copies.
  it.each([
    ['a block with an info string', ['a', '```md', 'x', '```', 'b'], [false, true, true, true, false]],
    ['a line that starts with inline code of three backticks', ['a', '```x``` y', '  ````x` y', 'b'], [false, false, false, false]],
    ['the same line inside a block, and a fence of tildes with a backtick after it', ['```', '```x```', '```', '~~~ `x`', 'y', '~~~', 'b'], [true, true, true, true, true, true, false]],
  ])('take the same lines for code: %s', (_name, lines, code) => {
    const fences = createRequire(join(process.cwd(), 'package.json'))('./harness/lib/code-fence.cjs') as { codeLines: () => (line: string) => boolean }
    expect(lines.map(fences.codeLines())).toEqual(code)
    expect(lines.map(codeLines())).toEqual(code)
    expect(linesWithFences(lines.join('\n')).map((line) => line.code)).toEqual(code)
    // Each line a heading, then a mention: the ones outside code are read.
    const outside = lines.flatMap((_line, index) => (code[index] ? [] : [index]))
    const after = (line: string): string => [...lines, line].join('\n')
    expect(mapSections(after('## Last')).map((section) => section.heading)).toEqual(['Last'])
    expect(firstHeading(after('# Last'))).toBe('Last')
    expect(adrNumbers(lines.map((line, index) => (/^ *[`~]{3}/u.test(line) ? line : `${line} ADR-000${index}`)).join('\n'))).toEqual(outside.filter((index) => !/^ *[`~]{3}/u.test(lines[index]!)).map((index) => `000${index}`))
  })
})

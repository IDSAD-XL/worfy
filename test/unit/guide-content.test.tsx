// What the worfy Guide says (worfy-guide ticket 03, ADR-0090), checked over every file it has: each
// Topic of the registry has its folder and each folder its line; topic.json, en.json and ru.json
// have the shape content.ts reads; every string has both its English and its Russian version; the
// pages a Topic was checked against and the files of its Under the hood are files of this repository
// at its commit; and the Guide's own labels exist in both languages.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GUIDE_CONTENT, GUIDE_STRINGS, TOPIC_FILES, topicMetaSchema, topicTextSchema } from '../../src/renderer/guide/content'
import { GUIDE_TOPICS } from '../../src/renderer/guide/registry'
import { translationGaps } from '../../src/renderer/guide/translation'

const REPO = join(import.meta.dirname, '..', '..')

/** The files of the repository at HEAD: what GitHub shows at the build's commit. */
function trackedAtHead(): Set<string> {
  const listed = execFileSync('git', ['-C', REPO, 'ls-tree', '-r', '--name-only', 'HEAD'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return new Set(listed.split('\n').filter(Boolean))
}

/** The files the working tree adds to HEAD: a Topic and the files it names may come in one commit. */
function addedInTree(): Set<string> {
  const listed = execFileSync('git', ['-C', REPO, 'ls-files', '--others', '--exclude-standard', '--cached'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return new Set(listed.split('\n').filter(Boolean))
}

const ids = [...TOPIC_FILES.meta.keys()].sort()

describe('the Topics of the Guide', () => {
  it('has at least the test Topic', () => {
    expect(ids).toContain('skeleton')
  })

  it('each registry entry has a folder with topic.json, en.json and ru.json, and each folder an entry', () => {
    expect(GUIDE_TOPICS.map((topic) => topic.id).sort()).toEqual(ids)
    expect([...TOPIC_FILES.en.keys()].sort()).toEqual(ids)
    expect([...TOPIC_FILES.ru.keys()].sort()).toEqual(ids)
    expect([...GUIDE_CONTENT.keys()].sort()).toEqual(ids)
    for (const id of TOPIC_FILES.flow.keys()) expect(ids, `${id}/Flow.tsx`).toContain(id)
  })

  it('each title of the registry is the title of en.json: the palette row and the Guide say the same', () => {
    for (const entry of GUIDE_TOPICS) expect(entry.title, entry.id).toBe(TOPIC_FILES.en.get(entry.id)?.title)
  })

  it.each(ids)('%s: topic.json and both texts have the shape the Guide reads', (id) => {
    expect(() => topicMetaSchema.parse(TOPIC_FILES.meta.get(id))).not.toThrow()
    expect(() => topicTextSchema.parse(TOPIC_FILES.en.get(id))).not.toThrow()
    expect(() => topicTextSchema.parse(TOPIC_FILES.ru.get(id))).not.toThrow()
  })

  it.each(ids)('%s: has Flow.tsx exactly when both texts have underTheHood.flow', (id) => {
    const hasFlow = TOPIC_FILES.flow.has(id)
    expect(TOPIC_FILES.en.get(id)?.underTheHood.flow !== undefined, `${id}: en.json`).toBe(hasFlow)
    expect(TOPIC_FILES.ru.get(id)?.underTheHood.flow !== undefined, `${id}: ru.json`).toBe(hasFlow)
  })

  it.each(ids)('%s: every string has its English and its Russian version', (id) => {
    expect(translationGaps(TOPIC_FILES.en.get(id), TOPIC_FILES.ru.get(id))).toEqual([])
  })

  it.each(ids)('%s: Under the hood describes exactly the files topic.json names', (id) => {
    const files = TOPIC_FILES.meta.get(id)?.files ?? []
    expect(Object.keys(TOPIC_FILES.en.get(id)?.underTheHood.files ?? {}).sort()).toEqual([...files].sort())
  })

  it('every page a Topic was checked against is a file of the repository, and its commit is written as a SHA', () => {
    // Whether the commit is in the history is for scripts/guide-lag.mjs to say: CI checks out only the
    // last two commits (fetch-depth 2), so the commit a Topic names is usually not there.
    const tracked = trackedAtHead()
    for (const id of ids) {
      for (const { page, sha } of TOPIC_FILES.meta.get(id)?.sources ?? []) {
        expect(tracked.has(page), `${id}: ${page}`).toBe(true)
        expect(sha, `${id}: ${page}`).toMatch(/^[0-9a-f]{7,40}$/)
      }
    }
  })

  it('every file of an Under the hood table is a file of the repository at its commit', () => {
    const known = new Set([...trackedAtHead(), ...addedInTree()])
    for (const id of ids) {
      for (const path of TOPIC_FILES.meta.get(id)?.files ?? []) expect(known.has(path), `${id}: ${path}`).toBe(true)
    }
  })
})

// The Epic overview has its part in the Topic Workflow (worfy-epic-overview ticket 14), not a Topic of its own: the
// Topic is checked against the overview's page, both texts name it, and the palette finds the Topic by its name.
describe('the Epic overview in the Guide', () => {
  const PAGE = 'docs/features/epic-overview.md'

  it('the Topic Workflow was checked against the page of the Epic overview, which has its Russian translation', () => {
    const known = new Set([...trackedAtHead(), ...addedInTree()])
    expect(TOPIC_FILES.meta.get('workflow')?.sources.map((source) => source.page)).toContain(PAGE)
    expect(known.has(PAGE), PAGE).toBe(true)
    expect(known.has('docs/features/ru/epic-overview.md'), 'docs/features/ru/epic-overview.md').toBe(true)
  })

  it('both texts of the Topic Workflow name the Epic overview, by its English name', () => {
    for (const language of ['en', 'ru'] as const) {
      const text = TOPIC_FILES[language].get('workflow')
      expect(text?.summary.join('\n'), language).toContain('Epic overview')
      expect(text?.underTheHood.text.join('\n'), language).toContain('Epic overview')
    }
  })

  it('the palette finds the Topic Workflow by «epic overview»', () => {
    expect(GUIDE_TOPICS.find((topic) => topic.id === 'workflow')?.keys).toContain('epic overview')
  })
})

// The Sequence view of a turn and the live Work track have their part in the Topic Sessions (worfy-agent-turn ticket
// 12), not a Topic of their own: the Topic is checked against the pages that describe them, both texts name them by
// their English names, and the palette finds the Topic by them.
describe('the Sequence and the live Work track in the Guide', () => {
  const PAGES = ['docs/features/transcripts-and-usage.md', 'docs/features/work-track.md']

  it('the Topic Sessions was checked against the pages of the Sequence and of Work track', () => {
    const pages = TOPIC_FILES.meta.get('sessions')?.sources.map((source) => source.page)
    for (const page of PAGES) expect(pages, page).toContain(page)
  })

  it('both texts of the Topic Sessions name the Sequence, a turn and the live Work track', () => {
    for (const language of ['en', 'ru'] as const) {
      const text = TOPIC_FILES[language].get('sessions')
      for (const part of [text?.summary.join('\n'), text?.underTheHood.text.join('\n')]) {
        expect(part, language).toContain('Sequence')
        expect(part, language).toContain('Work track')
        expect(part, language).toContain('Where time went')
      }
    }
  })

  it('the palette finds the Topic Sessions by «sequence», «turn» and «work track»', () => {
    const keys = GUIDE_TOPICS.find((topic) => topic.id === 'sessions')?.keys
    for (const key of ['sequence', 'turn', 'work track']) expect(keys, key).toContain(key)
  })
})

describe('the labels of the Guide', () => {
  it('exist in both languages', () => {
    expect(translationGaps(GUIDE_STRINGS.en, GUIDE_STRINGS.ru)).toEqual([])
  })
})

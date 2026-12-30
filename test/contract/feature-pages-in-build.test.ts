// The feature pages in the build (worfy-assistant ticket 17; spec, the section on the introduction and help): docs/features, English
// and Russian, go into the packaged app, where the Assistant's tools features_search and features_read read them.
// Nothing here builds anything: the settings of electron-builder.yml are checked against the folder main reads, and
// the pages the filter takes against the pages of the repository.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const REPO = join(import.meta.dirname, '..', '..')
const builder = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8').replace(/\r\n/g, '\n')

const electron = vi.hoisted(() => ({ app: { isPackaged: false, getAppPath: () => '/repo' } }))
vi.mock('electron', () => electron)

/** The entries of extraResources, each its from, to and filter, comments and blank lines left out. */
function extraResources(): { from: string; to: string; filter: string[] }[] {
  const lines = builder.split('\n')
  const start = lines.indexOf('extraResources:')
  expect(start).toBeGreaterThanOrEqual(0)
  const end = lines.findIndex((line, index) => index > start && /^\S/.test(line))
  const entries: { from: string; to: string; filter: string[] }[] = []
  let inFilter = false
  for (const line of lines.slice(start + 1, end < 0 ? undefined : end)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const from = /^- from: (\S+)$/u.exec(trimmed)?.[1]
    if (from !== undefined) {
      entries.push({ from, to: '', filter: [] })
      inFilter = false
      continue
    }
    const entry = entries.at(-1)!
    const to = /^to: (\S+)$/u.exec(trimmed)?.[1]
    if (to !== undefined) entry.to = to
    else if (trimmed === 'filter:') inFilter = true
    else if (inFilter && trimmed.startsWith('- ')) entry.filter.push(trimmed.slice(2).replace(/^'(.*)'$/u, '$1'))
  }
  return entries
}

describe('the feature pages in the packaged build', () => {
  it('electron-builder.yml puts docs/features, its Markdown pages only, into the folder main reads', async () => {
    const { FEATURE_PAGES_RESOURCE } = await import('../../src/main/assistant/help/feature-pages')
    expect(extraResources()).toContainEqual({ from: 'docs/features', to: FEATURE_PAGES_RESOURCE, filter: ['**/*.md'] })
  })

  it('the filter takes the English pages and the Russian translation under ru/', () => {
    const english = readdirSync(join(REPO, 'docs', 'features')).filter((name) => name.endsWith('.md'))
    const russian = readdirSync(join(REPO, 'docs', 'features', 'ru')).filter((name) => name.endsWith('.md'))
    expect(english.length).toBeGreaterThan(10)
    // `**/*.md` reaches into ru/: every translation a page has goes into the build with it.
    expect(russian.filter((name) => !english.includes(name))).toEqual([])
    expect(russian.length).toBeGreaterThan(10)
  })

  it('main reads them from <resources>/features in the packaged app, and from docs/features of the checkout otherwise', async () => {
    const { featurePagesDir, FEATURE_PAGES_RESOURCE } = await import('../../src/main/assistant/help/feature-pages')
    electron.app.isPackaged = true
    const resourcesPath = process.resourcesPath
    Object.defineProperty(process, 'resourcesPath', { value: '/Applications/worfy.app/Contents/Resources', configurable: true })
    try {
      expect(featurePagesDir()).toBe(join('/Applications/worfy.app/Contents/Resources', FEATURE_PAGES_RESOURCE))
    } finally {
      Object.defineProperty(process, 'resourcesPath', { value: resourcesPath, configurable: true })
      electron.app.isPackaged = false
    }
    expect(featurePagesDir()).toBe(join('/repo', 'docs', 'features'))
  })

  it('reads every page of both languages from that folder', async () => {
    const { readFeaturePages } = await import('../../src/main/assistant/help/feature-pages')
    const files = await readFeaturePages(join(REPO, 'docs', 'features'))
    const canvas = files.filter((file) => file.name === 'canvas')
    expect(canvas.map((file) => file.language).sort()).toEqual(['en', 'ru'])
    // Whatever line ends the checkout has (CRLF on Windows), the pages are read with \n only.
    expect(canvas.find((file) => file.language === 'ru')!.text).toMatch(/^# Canvas\n/u)
    expect(files.filter((file) => file.text.includes('\r')).map((file) => file.name)).toEqual([])
  })

  it('a search over the real pages finds the page of a feature, and nothing for what worfy does not do', async () => {
    const { readFeaturePages, searchFeaturePages } = await import('../../src/main/assistant/help/feature-pages')
    const files = await readFeaturePages(join(REPO, 'docs', 'features'))
    for (const language of ['en', 'ru'] as const) {
      const options = { language, version: null }
      expect(searchFeaturePages(files, 'Done shelf', 5, options)[0]).toMatchObject({ page: 'epic-frames', language })
      expect(searchFeaturePages(files, 'espresso descaling', 5, options)).toEqual([])
    }
  })

  it('finds the page a question is about, in English and in Russian, with the Cyrillic yo or ye', async () => {
    const { readFeaturePages, searchFeaturePages } = await import('../../src/main/assistant/help/feature-pages')
    const files = await readFeaturePages(join(REPO, 'docs', 'features'))
    const pages = (query: string, language: 'en' | 'ru'): string[] => searchFeaturePages(files, query, 5, { language, version: null }).map((hit) => hit.page)
    expect(pages('dark theme', 'en')).toContain('app-shell')
    // The Russian page writes the dark theme with the letter yo; a question typed with ye, and a short word in another
    // case, find it.
    expect(pages('темная тема', 'ru')).toContain('app-shell')
    expect(pages('тёмная тема', 'ru')).toContain('app-shell')
  })

  // Questions about what worfy does not have. Each word of them is somewhere in the pages — «a team's voice», «input»,
  // «spelling», «dark», «mode», «an emoji» — but no section is about it: an answer would be another feature's page.
  it.each(['voice input', 'spell check', 'dark mode', 'emoji'])('a search over the real pages for %s answers empty', async (query) => {
    const { readFeaturePages, searchFeaturePages } = await import('../../src/main/assistant/help/feature-pages')
    const files = await readFeaturePages(join(REPO, 'docs', 'features'))
    for (const language of ['en', 'ru'] as const) expect(searchFeaturePages(files, query, 5, { language, version: null }).map((hit) => hit.page)).toEqual([])
  })

  // The view of the numbers of a week is for the developer of worfy alone (worfy-insights ticket 12): nobody else is to hear of it
  // from their Assistant, so it is described in insights-server/README.md, which is not in the build.
  it.each(['weekly analytics', 'show weekly analytics', 'analytics', 'owner key', 'аналитика', 'аналитика недели'])('a search for %s finds nothing of the view that is for the developer of worfy', async (query) => {
    const { readFeaturePages, searchFeaturePages } = await import('../../src/main/assistant/help/feature-pages')
    const files = await readFeaturePages(join(REPO, 'docs', 'features'))
    // Other pages may have the words of a question for reasons of their own: the owner of a Ticket, a key of a file.
    for (const language of ['en', 'ru'] as const) {
      const pages = searchFeaturePages(files, query, 20, { language, version: null }).map((hit) => hit.page)
      expect(pages.filter((page) => ['storage-and-diagnostics', 'app-shell', 'assistant'].includes(page))).toEqual([])
    }
    const named = /weekly\s+analytics|owner\s+key|аналитик\p{L}*\s+недели|(?:main|renderer)\/insights\/week|insights\.week|insights-week-|numbers\.json/iu
    expect(files.filter(({ text }) => named.test(text)).map(({ name }) => name)).toEqual([])
  })
})

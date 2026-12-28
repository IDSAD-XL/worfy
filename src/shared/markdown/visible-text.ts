// The text a markdown message shows on screen: what find in a Session's transcript (worfy-ui
// ticket 26) counts in Claude's answers, so «N of M» counts what is painted. `[docs](https://…)`
// shows «docs», `**foo** bar` shows «foo bar».
//
// The pipeline is the one react-markdown runs for the transcript (src/renderer/markdown/Markdown.tsx:
// remark-parse, remark-gfm, the soft breaks, remark-rehype with HTML kept), and the text is joined the
// way the page joins its text nodes: no separator between elements, the «\n» kept between blocks,
// HTML as its text (react-markdown shows it, never runs it), no blank text inside a table (React
// drops it there), an image as its alt text or «image» (Markdown.tsx draws it so). React itself is
// not used: main imports this too. test/unit/session-find.test.tsx compares it with the page.
//
// With the values of Masking the text has the real ones where the chat puts them (rehypeMaskedValues of
// src/renderer/session/transcript-view.ts): in prose and code, not in a link, in raw HTML nor in an image's words.
// test/unit/session-find-masked.test.tsx compares that with the page.
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { mayHoldMasked, unmask, withBoth, type MaskedValues } from '../masking/shown'
import { remarkSoftBreaks } from './soft-breaks'

interface HastNode {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkSoftBreaks).use(remarkRehype, { allowDangerousHtml: true })

/** Elements whose blank text React leaves out (hast-util-to-jsx-runtime). */
const TABLE = new Set(['table', 'tbody', 'thead', 'tfoot', 'tr'])
const BLANK = /^[ \t\n\f\r]*$/

function walk(node: HastNode, out: string[], values?: MaskedValues): void {
  if (node.type === 'text' || node.type === 'raw') {
    const text = node.value ?? ''
    out.push(node.type === 'text' ? unmask(text, values) : text)
    return
  }
  if (node.type !== 'root' && node.type !== 'element') return
  if (node.tagName === 'img') {
    const alt = node.properties?.['alt']
    out.push(typeof alt === 'string' && alt !== '' ? alt : 'image')
    return
  }
  const table = node.tagName !== undefined && TABLE.has(node.tagName)
  for (const child of node.children ?? []) {
    if (table && (child.type === 'text' || child.type === 'raw') && BLANK.test(child.value ?? '')) continue
    walk(child, out, node.tagName === 'a' ? undefined : values)
  }
}

/** What markdown shows (markdownText), read once and kept for the next keystrokes. */
export interface TextCache {
  /** The text `markdown` shows: kept from an earlier call, or read now with `read`. */
  get: (markdown: string, read: (markdown: string) => string) => string
  /** Characters held now, keys and values. */
  chars: () => number
}

/**
 * Texts kept, the last ones used: a transcript asks for the same answers on each keystroke. Bounded
 * by `bound` characters, keys and values both — an answer can be 100 KB — and a text over a tenth of
 * the bound is not kept at all.
 */
export function textCache(bound: number): TextCache {
  const cache = new Map<string, string>()
  let held = 0
  return {
    get: (markdown, read) => {
      const known = cache.get(markdown)
      if (known !== undefined) {
        // Used again: it goes to the end, away from the next eviction.
        cache.delete(markdown)
        cache.set(markdown, known)
        return known
      }
      const text = read(markdown)
      const size = markdown.length + text.length
      if (size > bound / 10) return text
      for (const [oldest, value] of cache) {
        if (held + size <= bound) break
        cache.delete(oldest)
        held -= oldest.length + value.length
      }
      cache.set(markdown, text)
      held += size
      return text
    },
    chars: () => held,
  }
}

/** The bound of the cache behind markdownText. */
export const CACHED_CHARS = 4_000_000
const cache = textCache(CACHED_CHARS)

/** Characters the cache behind markdownText holds now, keys and values; read only, for tests. */
export const markdownCacheChars = (): number => cache.chars()

function read(markdown: string, values?: MaskedValues): string {
  const out: string[] = []
  walk(processor.runSync(processor.parse(markdown)) as HastNode, out, values)
  return out.join('')
}

/** The texts with real values in them, by the table they are of: they go with it. */
const maskedCaches = new WeakMap<MaskedValues, TextCache>()

/** The text `markdown` shows in the transcript (Markdown with `breaks`), with the real values of Masking when `values` are given. */
export function markdownText(markdown: string, values?: MaskedValues): string {
  if (!mayHoldMasked(markdown, values)) return cache.get(markdown, read)
  let masked = maskedCaches.get(values)
  if (masked === undefined) maskedCaches.set(values, (masked = textCache(CACHED_CHARS)))
  return masked.get(markdown, (text) => read(text, values))
}

/**
 * False when `markdown` cannot show `needle` (lower case): the letters of what is shown are the
 * letters of the source, in order, less the markup. An entity (`&#65;`), an image (its «image») and
 * a footnote (its number and «Footnotes») show letters the source may not have: always true then.
 * With `values`, those of a placeholder's real value count too.
 */
export function mayShow(text: string, needle: string, values?: MaskedValues): boolean {
  const markdown = withBoth(text, values)
  if (markdown.includes('&') || markdown.includes('![') || markdown.includes('[^')) return true
  const source = markdown.toLowerCase()
  let at = 0
  for (const char of needle) {
    // Spaces are passed over: lenient here costs one parse, never a missed match.
    if (char === ' ' || char === '\t') continue
    at = source.indexOf(char, at)
    if (at === -1) return false
    at += char.length
  }
  return true
}

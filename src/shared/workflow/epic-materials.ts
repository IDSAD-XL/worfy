// The materials of an Epic (worfy-epic-overview ticket 04, Seam 2 of its spec): the files its spec and its Tickets
// link to, the ADRs they name as `ADR-NNNN`, and the other files of the Epic's folder, each with its kind and whether it
// lies inside the read boundary. A pure function: the caller lists the folders and gives the texts, and reads only
// the materials this module puts inside the boundary (src/main/ipc/epic.ts).
//
// The rules (the spec's decisions of the advisor):
// - a relative link is resolved against the folder of the file it is in, as `tickets.read` does;
// - an absolute path counts only inside the Tickets root or the Workflow folder (the Project root in Full mode);
// - `ADR-NNNN` is `docs/adr/NNNN-*.md` of the Workflow folder: the Project root in Full mode, the folder outside the
//   repository in Silent mode;
// - the Product Session's drafts, the critic's reviews and the prototypes lie in `docs/product/` in Full mode and in
//   `<Workflow folder>/product/` in Silent mode (src/shared/product/paths.ts);
// - a link out of the boundary — `../` past it, a Windows drive or a UNC path, a `file:` address, a `..` written as
//   `%2e%2e` — is a material "not found", never read. A symlink that leads out is the reader's to refuse: this module
//   does not touch the file system.
//
// Shared by main and the tests; it takes the path rules of the platform as an argument (node's path, path.win32).
import { CRITIC_DIR, DRAFTS_DIR, PRODUCT_FULL_DIR, PRODUCT_SILENT_DIR } from '../product/paths'

/** What a material is, in the order the Materials tab groups them. */
export type MaterialKind = 'draft' | 'critic' | 'adr' | 'note' | 'prototype' | 'image' | 'pdf' | 'epic-file'

/** The part of node's path module this module uses: path.posix or path.win32. */
export interface MaterialPathRules {
  sep: string
  isAbsolute(path: string): boolean
  resolve(...paths: string[]): string
  relative(from: string, to: string): string
  dirname(path: string): string
  join(...paths: string[]): string
}

/** Where the workflow of the Project lies: absolute paths by the rules given. */
export interface MaterialPlaces {
  mode: 'full' | 'silent'
  /** The folder with `<epic>/spec.md` and `<epic>/issues/`. */
  ticketsRoot: string
  /** The Project root in Full mode, the Workflow folder in Silent mode. */
  workflowFolder: string
}

/** A link of a markdown text: its target decoded, without the `#fragment`; the line from 1; the header field it is in. */
export interface MarkdownLink {
  target: string
  line: number
  /** `Source`, `Critic`, `Status`… when the link is in a `Key: value` line of the header (before the first `## `); else null. */
  field: string | null
}

/** A file of the Epic whose text is read for links: spec.md or a Ticket file. */
export interface MaterialSource {
  /** Absolute, by the rules given. */
  path: string
  text: string
}

export interface PlannedMaterial {
  kind: MaterialKind
  /** Where the material lies, absolute by the rules given; null for an `ADR-NNNN` with no file. */
  path: string | null
  /** What names it: the link targets as written in the texts, `ADR-NNNN`, or the file's name in the Epic folder. */
  refs: string[]
  /** The files that name it, relative to the Epic's folder (`spec.md`, `issues/02-x.md`); empty for a file of the folder no text names. */
  from: string[]
  /**
   * True when the path lies inside the read boundary and the reader is to look for it; false: the material is "not
   * found" and nothing is read (outside the boundary, an address, an ADR with no file).
   */
  inside: boolean
}

export interface MaterialPlanInput {
  places: MaterialPlaces
  epic: string
  /** spec.md and the Ticket files with their texts. */
  sources: readonly MaterialSource[]
  /** The names in the ADR folder (`0107-workflow-read.md`); [] when it is not there. */
  adrFiles: readonly string[]
  /** The files of the Epic's folder, relative to it, `/` between the parts; spec.md and `issues/*.md` are left out here. */
  epicFiles: readonly string[]
  paths: MaterialPathRules
}

const FENCE = /^[ \t]*(`{3,}(?=[^`]*$)|~{3,})(.*)$/u
const INLINE_LINK = /!?\[(?:[^\]\\]|\\.)*\]\(\s*(<[^>\n]*>|[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/gu
const REFERENCE = /^ {0,3}\[[^\]]+\]:\s*(<[^>\n]*>|\S+)/u
const CODE_SPAN = /(`+)(?:(?!\1)[\s\S])*?\1/gu
const FIELD = /^([\p{L}\p{N}][\p{L}\p{N} _-]{0,39}):[ \t]+\S/u
const HEADING = /^#{1,6}[ \t]/u
const ADR = /\bADR-(\d{4})\b/gu
/** A scheme of an address: `https:`, `mailto:`; a single letter is a Windows drive and is not one. */
const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]+):/u
/** `C:`… — a drive letter, with or without a separator after it. */
const DRIVE = /^[A-Za-z]:/u
/** `\\host`… or `//host`… — a UNC or device path, or a network address without a scheme. */
const DOUBLE_SEPARATOR = /^[\\/]{2}/u

/** Each line of a markdown text with whether it lies in a fenced code block (its fence lines count as inside). */
function linesOf(markdown: string): { text: string; code: boolean }[] {
  let fence = ''
  // A byte order mark at the start is no part of the first line.
  return (markdown.charCodeAt(0) === 0xfeff ? markdown.slice(1) : markdown)
    .split(/\r?\n/u)
    .map((text) => {
      const f = FENCE.exec(text)
      if (fence !== '') {
        if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && /^[ \t]*$/u.test(f[2]!)) fence = ''
        return { text, code: true }
      }
      if (f) {
        fence = f[1]!
        return { text, code: true }
      }
      return { text, code: false }
    })
}

/** `%2e%2e` → `..`; a target that does not decode stays as written. */
function decoded(target: string): string {
  try {
    return decodeURIComponent(target)
  } catch {
    return target
  }
}

/** A place in a file after its name: `:42`, `:42:7`, `:42-50`. */
const PLACE = /:\d+(?:[:-]\d+)?$/u
/** What a place may follow: a name with an extension or a folder, and never an address (`https://example.com:80`). */
const FILE_NAME = /[\\/]|\.[A-Za-z]\w*$/u

/** The target of a link without its angle brackets, its `#fragment` or `?query` and the place in the file, decoded. */
export function cleanTarget(raw: string): string {
  const bare = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw
  const cut = bare.search(/[#?]/u)
  const target = decoded((cut === -1 ? bare : bare.slice(0, cut)).trim())
  const file = target.replace(PLACE, '')
  return FILE_NAME.test(file) && !SCHEME.test(file) ? file : target
}

/**
 * The links of a markdown text, outside code blocks and code spans: inline links and images `[text](target)`,
 * `![alt](target)`, and reference definitions `[name]: target`. A link that is only a `#fragment` is not one.
 */
export function markdownLinks(markdown: string): MarkdownLink[] {
  const links: MarkdownLink[] = []
  let inHeader = true
  let field: string | null = null
  linesOf(markdown).forEach(({ text, code }, at) => {
    if (code) {
      field = null
      return
    }
    if (HEADING.test(text)) {
      if (!/^#[ \t]/u.test(text)) inHeader = false
      field = null
    } else if (text.trim() === '') field = null
    else if (inHeader) {
      const match = FIELD.exec(text)
      if (match) field = match[1]!
    }
    const plain = text.replace(CODE_SPAN, (span) => ' '.repeat(span.length))
    const found: string[] = []
    for (const match of plain.matchAll(INLINE_LINK)) found.push(match[1]!)
    const reference = REFERENCE.exec(plain)
    if (reference) found.push(reference[1]!)
    for (const raw of found) {
      const target = cleanTarget(raw)
      if (target !== '') links.push({ target, line: at + 1, field: inHeader ? field : null })
    }
  })
  return links
}

/** The four digits of each `ADR-NNNN` outside fenced code blocks, each once, in the order met. */
export function adrNumbers(markdown: string): string[] {
  const numbers = new Set<string>()
  for (const { text, code } of linesOf(markdown)) if (!code) for (const match of text.matchAll(ADR)) numbers.add(match[1]!)
  return [...numbers]
}

/** Whether `path` is `base` or lies under it, by the text of both (the rules' relative: case on Windows). */
export function liesIn(base: string, path: string, paths: MaterialPathRules): boolean {
  const rel = paths.relative(base, path)
  return rel === '' || !(rel === '..' || rel.startsWith(`..${paths.sep}`) || paths.isAbsolute(rel))
}

/** Whether `path` lies inside the read boundary: the Tickets root or the Workflow folder. */
export function insideBoundary(places: MaterialPlaces, path: string, paths: MaterialPathRules): boolean {
  return liesIn(places.ticketsRoot, path, paths) || liesIn(places.workflowFolder, path, paths)
}

/** The ADR folder: `docs/adr` of the Workflow folder (the Project root in Full mode). */
export function adrFolder(places: MaterialPlaces, paths: MaterialPathRules): string {
  return paths.join(places.workflowFolder, 'docs', 'adr')
}

/** The Product Session folder: `docs/product` in Full mode, `<Workflow folder>/product` in Silent mode. */
export function productDir(places: MaterialPlaces, paths: MaterialPathRules): string {
  return places.mode === 'silent' ? paths.join(places.workflowFolder, PRODUCT_SILENT_DIR) : paths.join(places.workflowFolder, ...PRODUCT_FULL_DIR)
}

/** The file of `ADR-NNNN` among the names of the ADR folder: `NNNN-*.md`, the first by name; null when there is none. */
export function adrFile(number: string, names: readonly string[]): string | null {
  return [...names].sort().find((name) => name.startsWith(`${number}-`) && name.endsWith('.md')) ?? null
}

const IMAGE = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp)$/iu

/** The kind by the file's name alone: a prototype, a picture, a PDF; null for any other. */
function kindByName(path: string): MaterialKind | null {
  const lower = path.toLowerCase()
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'prototype'
  if (IMAGE.test(lower)) return 'image'
  if (lower.endsWith('.pdf')) return 'pdf'
  return null
}

/** The kind of a linked file inside the boundary, by where it lies and what names it. */
function kindOf(path: string, field: string | null, input: MaterialPlanInput, epicDir: string): MaterialKind {
  const { places, paths } = input
  if (liesIn(adrFolder(places, paths), path, paths)) return 'adr'
  const product = productDir(places, paths)
  if (liesIn(product, path, paths)) {
    const parts = paths.relative(product, path).split(paths.sep)
    if (parts[0] === CRITIC_DIR) return 'critic'
    if (parts.slice(0, -1).includes(DRAFTS_DIR)) return kindByName(path) ?? 'draft'
  }
  if (field !== null && field.toLowerCase() === 'critic') return 'critic'
  return kindByName(path) ?? (liesIn(epicDir, path, paths) ? 'epic-file' : 'note')
}

/**
 * Where a link's target lies: an absolute path by the rules given, `outside` for a target that is never read (out of
 * the boundary, a drive or UNC path, a `file:` address), or `address` for a web or mail address, which is no material.
 */
export function locateLink(target: string, from: string, places: MaterialPlaces, paths: MaterialPathRules): { at: 'inside' | 'outside'; path: string | null } | { at: 'address' } {
  const scheme = SCHEME.exec(target)
  if (scheme) return scheme[1]!.toLowerCase() === 'file' ? { at: 'outside', path: null } : { at: 'address' }
  // A drive or a UNC path counts only as an absolute path of these rules (Windows), inside the boundary: `C:x` (the
  // drive's current folder) and a UNC path on POSIX are never resolved.
  if ((DRIVE.test(target) || DOUBLE_SEPARATOR.test(target)) && !paths.isAbsolute(target)) return { at: 'outside', path: null }
  if (DRIVE.test(target) && !/^[A-Za-z]:[\\/]/u.test(target)) return { at: 'outside', path: null }
  const path = paths.isAbsolute(target) ? paths.resolve(target) : paths.resolve(paths.dirname(from), target)
  return insideBoundary(places, path, paths) ? { at: 'inside', path } : { at: 'outside', path }
}

/**
 * The materials of the Epic: what its spec and Tickets link to and the ADRs they name, then the other files of its
 * folder. One entry per file: two links to one file give one material with both refs. The spec and the Epic's own
 * Tickets are not materials; links to them are left out.
 */
export function planMaterials(input: MaterialPlanInput): PlannedMaterial[] {
  const { places, paths, epic } = input
  const epicDir = paths.join(places.ticketsRoot, epic)
  const own = (path: string): boolean => {
    if (!liesIn(epicDir, path, paths)) return false
    const parts = paths.relative(epicDir, path).split(paths.sep)
    return (parts.length === 1 && parts[0]!.toLowerCase() === 'spec.md') || (parts.length === 2 && parts[0]!.toLowerCase() === 'issues' && parts[1]!.endsWith('.md'))
  }
  const fromName = (source: MaterialSource): string => paths.relative(epicDir, source.path).split(paths.sep).join('/')
  const byKey = new Map<string, PlannedMaterial>()
  const add = (key: string, make: () => PlannedMaterial, ref: string, from: string | null): void => {
    let material = byKey.get(key)
    if (material === undefined) {
      material = make()
      byKey.set(key, material)
    }
    if (!material.refs.includes(ref)) material.refs.push(ref)
    if (from !== null && !material.from.includes(from)) material.from.push(from)
  }

  for (const source of input.sources) {
    const from = fromName(source)
    for (const link of markdownLinks(source.text)) {
      const where = locateLink(link.target, source.path, places, paths)
      if (where.at === 'address') continue
      if (where.at === 'inside' && own(where.path!)) continue
      const key = where.path === null ? `outside\0${link.target}` : `path\0${where.path}`
      add(
        key,
        () => ({
          kind: where.at === 'inside' ? kindOf(where.path!, link.field, input, epicDir) : (kindByName(link.target) ?? (link.field?.toLowerCase() === 'critic' ? 'critic' : 'note')),
          path: where.path,
          refs: [],
          from: [],
          inside: where.at === 'inside',
        }),
        link.target,
        from,
      )
    }
    for (const number of adrNumbers(source.text)) {
      const name = adrFile(number, input.adrFiles)
      const path = name === null ? null : paths.join(adrFolder(places, paths), name)
      add(path === null ? `adr\0${number}` : `path\0${path}`, () => ({ kind: 'adr', path, refs: [], from: [], inside: path !== null && insideBoundary(places, path, paths) }), `ADR-${number}`, from)
    }
  }

  for (const file of input.epicFiles) {
    const parts = file.split('/')
    if (parts.some((part) => part === '' || part === '.' || part === '..')) continue
    const path = paths.join(epicDir, ...parts)
    if (own(path)) continue
    add(`path\0${path}`, () => ({ kind: kindByName(path) ?? 'epic-file', path, refs: [], from: [], inside: insideBoundary(places, path, paths) }), file, null)
  }
  return [...byKey.values()]
}

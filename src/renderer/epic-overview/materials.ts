// What the Materials tab of the Epic overview shows of the materials `epic.read` found (worfy-epic-overview ticket 07;
// the spec's Decision, points 3 and 4, and the adviser's decisions on where the materials lie and on empty parts named): the
// materials grouped by kind, why one is «not found», how each one is shown in place, and where a link inside a material
// leads. Pure: no DOM, no channel.
//
// Shown in place: markdown (the one renderer of the app), text and code (read only, in a monospace block with Copy) —
// the files `epic.material` reads, text only — a picture (`.png`, `.jpg`, `.gif`, `.webp`, `.avif`, `.bmp`, `.svg`) as
// an <img> of the bytes `epic.image` reads, which runs no script of the file, and a PDF in the viewer main walls
// (`epic.pdf.open`, src/main/epic/pdf-viewer.ts), all inside the same read boundary (src/main/ipc/epic.ts). Any other
// picture (`.ico`) opens in the default app through `shell.openInEditor`, with its checks; a prototype `.html` runs in
// the prototype viewer of Results (ticket 08), on a walled page of its own. Nothing a material holds runs in the window.
import { pictureTypeOf, type EpicMaterial } from '../../shared/ipc/epic'

export type MaterialKind = EpicMaterial['kind']

/** The kinds in the order the tab groups them, with the heading of each group. */
export const MATERIAL_GROUPS: readonly { kind: MaterialKind; heading: string }[] = [
  { kind: 'draft', heading: 'Product Session drafts' },
  { kind: 'critic', heading: 'Critic reviews' },
  { kind: 'adr', heading: 'ADRs' },
  { kind: 'note', heading: 'Notes' },
  { kind: 'prototype', heading: 'Prototypes' },
  { kind: 'image', heading: 'Images' },
  { kind: 'pdf', heading: 'PDFs' },
  { kind: 'epic-file', heading: 'Files of the Epic folder' },
]

/** The groups of the tab: each kind that has a material, in the order of MATERIAL_GROUPS, the materials as listed. */
export function materialGroups(materials: readonly EpicMaterial[]): { kind: MaterialKind; heading: string; materials: EpicMaterial[] }[] {
  return MATERIAL_GROUPS.map((group) => ({ ...group, materials: materials.filter((each) => each.kind === group.kind) })).filter((group) => group.materials.length > 0)
}

/** A material's key in the tab: its path, else what names it. */
export const materialKey = (material: EpicMaterial): string => material.path ?? `ref:${material.shown}`

/** Why a material is «not found», in words the tab shows beside its path. */
export function notFoundReason(material: EpicMaterial): string {
  if (material.path === null) {
    return material.refs.some((ref) => /^ADR-\d+$/u.test(ref)) ? 'No ADR file has this number.' : 'The link is no path of a file.'
  }
  return 'No such file inside the Tickets root or the Workflow folder; a link that leads outside them is not read.'
}

/** How a material is shown in place: by the end of its file name. */
export type MaterialView =
  | { as: 'markdown' }
  | { as: 'code'; language: string }
  | { as: 'text' }
  /** A picture `epic.image` reads: an <img> of its bytes. */
  | { as: 'picture' }
  /** A PDF: Chromium's viewer in a <webview> main walls (`epic.pdf.open`). */
  | { as: 'pdf' }
  /** A picture no channel reads (`.ico`): it opens in the default app. */
  | { as: 'outside' }
  /** A prototype `.html`: run in the prototype viewer of Results (ticket 08). */
  | { as: 'prototype' }

/** The language of a code file's block, by its extension. */
const CODE: Readonly<Record<string, string>> = {
  ts: 'ts',
  tsx: 'tsx',
  mts: 'ts',
  cts: 'ts',
  js: 'js',
  jsx: 'jsx',
  mjs: 'js',
  cjs: 'js',
  json: 'json',
  jsonc: 'json',
  css: 'css',
  scss: 'scss',
  py: 'python',
  sh: 'sh',
  zsh: 'sh',
  bash: 'sh',
  ps1: 'powershell',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  rs: 'rust',
  go: 'go',
  swift: 'swift',
  java: 'java',
  kt: 'kotlin',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  rb: 'ruby',
  sql: 'sql',
  xml: 'xml',
}


/** The extension of the last part of `path`, lower case; '' when it has none. */
function extensionOf(path: string): string {
  const name = path.split(/[/\\]/u).pop() ?? ''
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}

/** How the file at `path` is shown in place. */
export function materialView(path: string): MaterialView {
  const extension = extensionOf(path)
  if (extension === 'md' || extension === 'markdown') return { as: 'markdown' }
  if (extension === 'html' || extension === 'htm') return { as: 'prototype' }
  if (extension === 'pdf') return { as: 'pdf' }
  if (pictureTypeOf(path) !== null) return { as: 'picture' }
  if (extension === 'ico') return { as: 'outside' }
  const language = CODE[extension]
  return language === undefined ? { as: 'text' } : { as: 'code', language }
}

/**
 * The text of a code or text file as one fenced block of markdown, so the one renderer draws it read only in its
 * monospace block with Copy: the fence is longer than any run of backticks in the text, so nothing in it ends the block.
 */
export function fenced(text: string, language = ''): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/gu)].map((run) => run[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${language}\n${text.replace(/\r\n?/gu, '\n').replace(/\n$/u, '')}\n${fence}`
}

const isAbsolute = (path: string): boolean => path.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(path) || path.startsWith('\\\\')

/** A path with `/` between its parts and `.` and `..` worked out; a Windows drive or share keeps its start. */
function normal(path: string): string {
  const slashed = path.replace(/\\/gu, '/')
  const lead = /^(?:[A-Za-z]:\/|\/\/|\/)/u.exec(slashed)?.[0] ?? ''
  const parts: string[] = []
  for (const part of slashed.slice(lead.length).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return `${lead}${parts.join('/')}`
}

/** The link target without its `#anchor`, `?query` and surrounding `<…>`, decoded. */
function targetOf(href: string): string {
  const bare = href.replace(/^<|>$/gu, '').replace(/[#?].*$/u, '')
  try {
    return decodeURIComponent(bare)
  } catch {
    return bare
  }
}

/**
 * Where a file link inside the material at `path` leads: the path of a material the channel found there, resolved from
 * the material's own folder; null — «not found», nothing opens — for any other. The overview opens only what the read
 * boundary let through.
 */
export function materialFileLink(materials: readonly EpicMaterial[], path: string): (href: string) => string | null {
  const folder = normal(path).replace(/\/[^/]*$/u, '')
  return (href) => {
    const target = targetOf(href)
    if (target === '') return null
    const wanted = normal(isAbsolute(target) ? target : `${folder}/${target}`)
    const material = materials.find((each) => each.found && each.path !== null && normal(each.path) === wanted)
    return material?.path ?? null
  }
}

/** The words a material's «from» line says: the files of the Epic that name it. */
export const namedIn = (material: EpicMaterial): string => (material.from.length === 0 ? '' : `Named in ${material.from.join(', ')}`)

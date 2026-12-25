// What the Epic overview (EpicOverview.tsx, worfy-epic-overview ticket 05) makes of the texts `epic.read` gives: the
// text of spec.md the Spec tab draws, the words of a section title for its table of contents, and where a file link of
// the spec or of a result leads — only to a material the channel found. Pure: nothing here reads a file.
import type { EpicMaterial, EpicRead } from '../../shared/ipc/epic'

type OverviewSpec = NonNullable<EpicRead['overview']['spec']>
type OverviewTicket = EpicRead['overview']['tickets'][number]

/** A Ticket's title without the number epic-status may put before it («03 — Receipt» → «Receipt»). */
export const titleOf = (ticket: Pick<OverviewTicket, 'num' | 'title'>): string => ticket.title.replace(/^\s*0*(\d+)\s*[—–:.-]\s*/u, (all, num: string) => (Number(num) === ticket.num ? '' : all)) || ticket.title

/** The text of a section title as it reads: code marks, emphasis and links reduced to their words. */
export function plainTitle(title: string): string {
  return title
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/[`*_]/gu, '')
    .trim()
}

/**
 * The text of spec.md the Spec tab draws: without its H1 — the header of the view shows the title — and without the
 * header lines (`Status:`, `Critic:`, `Source:`… with their continuation lines), which the tab shows as a table.
 * Everything else stays, the words between the header lines and the first section too.
 */
export function specBody(text: string, spec: OverviewSpec): string {
  const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/u)
  const end = spec.sections.length > 0 ? spec.sections[0]!.line - 1 : lines.length
  const drop = new Set<number>()
  const title = lines.findIndex((line, at) => at < end && /^#[ \t]/u.test(line))
  if (title !== -1) drop.add(title)
  const starts = new Set(spec.fields.map((field) => field.line - 1))
  for (const field of spec.fields) {
    drop.add(field.line - 1)
    // The continuation lines the model joined: up to a blank line, a list item, a heading or the next field.
    for (let at = field.line; at < end && !starts.has(at); at++) {
      const line = lines[at]!
      if (line.trim() === '' || /^\s*(?:[-*+]|\d+[.)])\s/u.test(line) || /^#{1,6}[ \t]/u.test(line)) break
      drop.add(at)
    }
  }
  return lines
    .filter((_, at) => !drop.has(at))
    .join('\n')
    .replace(/^\s*\n/u, '')
}

/** A link target as the materials name it: without angle brackets, `#fragment` and `?query`, decoded. */
function refOf(href: string): string {
  const bare = href.startsWith('<') && href.endsWith('>') ? href.slice(1, -1) : href
  const cut = bare.search(/[#?]/u)
  const target = (cut === -1 ? bare : bare.slice(0, cut)).trim()
  try {
    return decodeURIComponent(target)
  } catch {
    return target
  }
}

/** `/` between the parts, `.` and `..` resolved; a `..` above the start of a relative path is kept. */
function normal(path: string): string {
  const slashed = path.replace(/\\/gu, '/')
  const root = /^(?:[A-Za-z]:\/|\/)/u.exec(slashed)?.[0] ?? ''
  const out: string[] = []
  for (const part of slashed.slice(root.length).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..' && out.length > 0 && out.at(-1) !== '..') out.pop()
    else if (part !== '..' || root === '') out.push(part)
  }
  return root + out.join('/')
}

const isAbsolute = (path: string): boolean => /^(?:[A-Za-z]:[\\/]|[\\/])/u.test(path)
const folderOf = (file: string): string => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '')

/**
 * The absolute folder of the Epic, by the materials: a material that lies in it, named from a file of the Epic by a
 * link that does not leave the folder (`notes.md` in spec.md, `../notes.md` in an issue) or by its own name (a file of
 * the folder), is `<folder>/<that path>`, and the folder ends with the Epic's name. The folder most materials agree on;
 * null when none says.
 */
function epicFolderOf(materials: readonly EpicMaterial[], epic: string): string | null {
  const votes = new Map<string, number>()
  for (const material of materials) {
    if (!material.found || material.path === null) continue
    const path = normal(material.path)
    const inside = material.from.length === 0 ? material.refs : material.from.flatMap((from) => material.refs.map((ref) => (isAbsolute(ref) ? '' : normal(`${folderOf(from)}/${ref}`))))
    for (const rel of inside) {
      if (rel === '' || rel.startsWith('..') || !path.endsWith(`/${rel}`)) continue
      const folder = path.slice(0, path.length - rel.length - 1)
      if (folder.endsWith(`/${epic}`)) votes.set(folder, (votes.get(folder) ?? 0) + 1)
    }
  }
  let best: string | null = null
  for (const [folder, count] of votes) if (best === null || count > votes.get(best)!) best = folder
  return best
}

/**
 * Where a file link of the Epic file `from` (`spec.md`, `issues/01-x.md`) of Epic `epic` leads: the path of the
 * material the channel found for it, or null — «not found» — for one it did not find or does not know. The link is
 * resolved from the folder of `from` and compared with the material's path: a material's `refs` and `from` are lists
 * of all its names and all the files that name it, so `notes.md` in an issue is not the `notes.md` of spec.md.
 */
export function fileLinkOf(materials: readonly EpicMaterial[], epic: string, from: string): (href: string) => string | null {
  const folder = epicFolderOf(materials, epic)
  return (href) => {
    const ref = refOf(href)
    const target = isAbsolute(ref) ? normal(ref) : folder === null ? null : normal(`${folder}/${folderOf(from)}/${ref}`)
    // shortcut: without a material that tells the Epic's folder, the link is matched by its names alone, as before ticket 05's review
    const material = materials.find((each) => each.from.includes(from) && each.refs.includes(ref) && (target === null || (each.path !== null && normal(each.path) === target)))
    return material !== undefined && material.found ? material.path : null
  }
}

/** The first paragraph of a result: what the Overview tab quotes. */
export const firstParagraph = (text: string): string => text.split(/\r?\n[ \t]*\r?\n/u)[0] ?? text

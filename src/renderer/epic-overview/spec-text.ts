// What the Epic overview (EpicOverview.tsx, worfy-epic-overview ticket 05) makes of the texts `epic.read` gives: the
// text of spec.md the Spec tab draws, the words of a section title for its table of contents, and where a file link of
// the spec or of a result leads — only to a material the channel found. Pure: nothing here reads a file.
import type { EpicMaterial, EpicRead } from '../../shared/ipc/epic'

type OverviewSpec = NonNullable<EpicRead['overview']['spec']>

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

/**
 * Where a file link of the Epic file `from` (`spec.md`, `issues/01-x.md`) leads: the path of the material the channel
 * found for it, or null — «not found» — for one it did not find or does not know.
 */
export function fileLinkOf(materials: readonly EpicMaterial[], from: string): (href: string) => string | null {
  return (href) => {
    const ref = refOf(href)
    const material = materials.find((each) => each.from.includes(from) && each.refs.includes(ref))
    return material !== undefined && material.found ? material.path : null
  }
}

/** The first paragraph of a result: what the Overview tab quotes. */
export const firstParagraph = (text: string): string => text.split(/\r?\n[ \t]*\r?\n/u)[0] ?? text

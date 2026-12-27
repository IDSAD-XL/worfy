// The Confluence pages an epic links to (worfy-jira ticket 03): which links of the texts name a page of the same site, and
// one page read by the id in its link.
//
// - No address of a text is ever opened: worfy takes the id of a page out of a link to the site of the epic and asks
//   `getConfluenceContent` for that id on that site. A link to any other host is only named. The links inside a page
//   are not looked at.
// - A page that cannot be read is told with the reason, and the epic is read all the same. Only what stops every call,
//   an ended sign-in, a limit, a cut connection, ends the reading.
// - The form of a page that was read was never seen on a real site (the test site has no Confluence): it follows the
//   description of the tool, so the places of a title, an id and a version are looked for in the page and in its `metadata`.
import { z } from 'zod'
import { parseJiraRef } from '../../shared/jira/types'
import type { JiraClient, JiraFailure, JiraSite, Said } from './client'

/** The most pages read for one epic, a call each. */
export const MAX_JIRA_PAGES = 50

/** A page as the snapshot keeps it. */
export const snapshotPageSchema = z.object({
  /** What the links name it by: its id, or the key of a tiny link. */
  refs: z.array(z.string()).min(1),
  title: z.string(),
  /** Confluence counts the versions of a page; null when it gave none. Ticket 06 tells a change by it. */
  version: z.number().int().nullable(),
  body: z.string(),
})
export type SnapshotPage = z.output<typeof snapshotPageSchema>

/** A text of the epic with the key of its issue. */
export interface LinkedText {
  key: string
  text: string
}

/** What the texts of an epic link to. */
export interface JiraTextLinks {
  /** By what the link names the page by; `name` is the title in the address, `keys` the issues that link it. */
  pages: Map<string, { name: string | null; keys: string[] }>
  /** Other content of the site's Confluence, or an address of it that names no page. */
  content: Map<string, string>
  /** The hosts of the other links, and how many different addresses of each. */
  others: Map<string, Set<string>>
  /** Pictures that stand in the texts. */
  pictures: number
}

/** With an end of each part: a text of a stranger must not make the search slow. */
const PICTURE = /!\[[^\]]{0,500}\]\([^)]{0,2000}\)|<img\b[^>]{0,2000}>/giu
/** An address, or one without its host as HTML may have it. The end of a Markdown link, a tag or a quote ends it. */
const ADDRESS = /https?:\/\/[^\s<>"'`|\\)\]}]+|(?<=["(])\/wiki\/[^\s<>"'`|\\)\]}]+/giu
const OTHER_CONTENT = /\/(whiteboard|database|folder|embed)s?\/\d+/u

/** What `path`, without `/wiki`, names: the id of a page or of a blog post, or the key of a tiny link; null for neither. */
function refOf({ searchParams }: URL, path: string): string | null {
  const id = /\/pages\/(?:edit(?:-v2)?\/)?(\d{1,19})(?:\/|$)/u.exec(path)?.[1] ?? /\/blog\/(?:\d{4}\/\d\d\/\d\d\/)?(?!\d{4}\/\d\d\/)(\d{1,19})(?:\/|$)/u.exec(path)?.[1]
  if (id !== undefined) return id
  const tiny = /^\/x\/([\w-]{1,64})\/?$/u.exec(path)?.[1]
  if (tiny !== undefined) return tiny
  const asked = searchParams.get('pageId')
  return asked !== null && /^\d{1,19}$/u.test(asked) ? asked : null
}

/** The title an address of a page ends with: `/pages/123/Export+rules`. */
function nameOf(path: string): string | null {
  const last = /\/\d+\/([^/]+)\/?$/u.exec(path)?.[1]
  if (last === undefined) return null
  try {
    return decodeURIComponent(last.replaceAll('+', ' '))
  } catch {
    return null
  }
}

/** The links of `texts`, for the site `site` (its origin). A link to an issue of the epic itself is none. */
export function linksOf(texts: readonly LinkedText[], site: string): JiraTextLinks {
  const host = new URL(site).host
  const own = new Set(texts.map(({ key }) => key))
  const found: JiraTextLinks = { pages: new Map(), content: new Map(), others: new Map(), pictures: 0 }
  for (const { key, text } of texts) {
    const bare = text.replaceAll(PICTURE, () => {
      found.pictures += 1
      return ' '
    })
    for (const [written] of bare.matchAll(ADDRESS)) {
      // The end of the sentence is no part of it.
      const address = written.replaceAll('&amp;', '&').replace(/[.,;:!?]{1,9}$/u, '')
      if (!URL.canParse(address, site)) continue
      const url = new URL(address, site)
      const path = url.host === host ? /^(?:\/wiki)?(\/x\/.*)$|^\/wiki(\/.*)$/u.exec(url.pathname) : null
      if (path === null) {
        const issue = url.host === host ? parseJiraRef(url.href)?.key : undefined
        if (issue === undefined || !own.has(issue)) found.others.set(url.host, (found.others.get(url.host) ?? new Set()).add(url.href))
        continue
      }
      const inside = path[1] ?? path[2] ?? ''
      const ref = refOf(url, inside)
      if (ref === null) {
        found.content.set(inside, OTHER_CONTENT.exec(inside)?.[1] ?? 'address')
        continue
      }
      const page = found.pages.get(ref) ?? { name: null, keys: [] }
      page.name ??= nameOf(inside)
      if (!page.keys.includes(key)) page.keys.push(key)
      found.pages.set(ref, page)
    }
  }
  return found
}

// ── one page ──────────────────────────────────────────────────────────────────

const id = z.union([z.string(), z.number()]).transform(String)
const version = z.union([z.number().int(), z.object({ number: z.number().int() }).transform(({ number }) => number)])
const body = z.union([z.string(), z.object({ value: z.string() }).transform(({ value }) => value)])
const about = z.object({ id: id.nullish(), title: z.string().nullish(), version: version.nullish() })
const pageForm = about
  .extend({ body, metadata: about.nullish() })
  .transform(({ metadata, ...page }) => ({ id: page.id ?? metadata?.id ?? null, title: page.title ?? metadata?.title ?? null, version: page.version ?? metadata?.version ?? null, body: page.body }))
  .refine(({ title }) => title !== null, { path: ['title'] })

export type PageAnswer =
  | { page: SnapshotPage; id: string | null }
  /** `all`: no other page of the site will be read either. */
  | { why: string; all?: true }

/** The reason in the words of the view; undefined for a failure that is not this page's. `said`: what an answer of the tool said itself. */
function whyNot(failure: JiraFailure, said: Said | undefined): PageAnswer | undefined {
  switch (failure.kind) {
    case 'off':
    case 'sign-in':
    case 'limit':
      return undefined
    case 'unreachable':
      return said === undefined ? undefined : { why: 'Confluence did not give this page.' }
    case 'not-found':
      return /have Confluence/iu.test(said?.message ?? '') ? { why: 'This site has no Confluence.', all: true } : { why: 'Deleted, or hidden from you.' }
    case 'closed':
      return said === undefined ? { why: `Confluence does not let worfy use the tool ${failure.tool}. An administrator of your Atlassian organization can open it.`, all: true } : { why: 'You may not see this page.' }
    case 'unknown-form':
      return { why: 'Confluence answered in a form worfy does not know.' }
    case 'refused':
      return { why: failure.message.replace(/^Jira refused/u, 'Confluence refused') }
  }
}

/** The page the links name by `ref`, or why there is none. */
export function readPage(client: JiraClient, site: JiraSite, ref: string): Promise<PageAnswer> {
  const asked = pageForm.refine((page) => page.id === null || page.id === ref || !/^\d+$/u.test(ref), { path: ['id'] })
  const form = asked.transform((page): PageAnswer => ({ id: page.id, page: { refs: [ref], title: page.title ?? '', version: page.version, body: page.body } }))
  return client.read('getConfluenceContent', { cloudId: site.id, contentId: ref, detail: 'full', content_format: 'markdown' }, form, { instead: whyNot })
}

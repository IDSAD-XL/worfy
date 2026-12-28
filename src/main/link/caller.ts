// Who made an IPC call, and what a call from a Linked machine may reach (worfy-link ticket 08;
// ADR-0052, point 6: with access on, a Linked machine may do everything in the Projects of this
// Machine — in them, not anywhere on the disk).
//
// A window's `event.sender` is its webContents, whose id is a number. A sender whose id is a
// string — a client without a window, "<kind>:<name>" (src/main/clients.ts), such as the clients of
// a link connection (ipc-adapter.ts, "link:<machineId>/<n>") — counts as a call from outside this
// Machine's screen. The handlers that take a path from the caller (a cwd, a Project root, a file to
// attach) check it with insideProjects() for such a call; a window's call goes on as before. One such
// client is not from outside: the chat of the Assistant ("assistant:<n>", src/main/assistant/calls/client.ts)
// calls for the person at this screen, and is let through as their window is.
//
// "Inside" is decided on real paths: the path and every Project root go through realpath (the
// native one, which on macOS also gives the case the disk has), so `..`, a symbolic link out of a
// Project, or another spelling of a folder does not pass. A path that does not exist yet is judged
// by its nearest existing folder. On Windows a UNC or device path outside the Projects is refused by
// its text, before realpath: realpath would contact the host it names (offTheMachine, below).
import { lstatSync, realpathSync } from 'node:fs'
import * as nativePath from 'node:path'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { CANVAS_IMAGES_STORE, projectLabelOf } from '../../shared/images'
import { ASSISTANT_CLIENT_KIND } from '../clients'
import { walkLinksSync, type LinkFsSync } from '../remote-links'

/** Whether a call came from somewhere else than a window of this Machine (see the top of the file). */
export function isRemoteCall(event: { readonly sender?: unknown }): boolean {
  const sender = event.sender
  if (typeof sender !== 'object' || sender === null) return false
  // A client of a link connection, like any client without a window, has a string id.
  const { id } = sender as { id?: unknown }
  return typeof id === 'string' && !id.startsWith(`${ASSISTANT_CLIENT_KIND}:`)
}

/**
 * The real path. For a path that does not exist (yet): the real path of its nearest existing
 * folder, then the missing names as they are (a `..` after a missing name cannot lead through a
 * link: there is none). A symbolic link that leads nowhere gives null: there is no telling where it
 * will lead. Null too when a folder cannot be read.
 */
function real(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
  }
  // Something is there after all: a symbolic link that leads nowhere yet, so nobody knows where.
  if (lstatSync(path, { throwIfNoEntry: false }) !== undefined) return null
  const name = basename(path)
  const parent = dirname(path)
  if (parent === path) return null
  const head = real(parent)
  return head === null ? null : join(head, name)
}

/** Links that are never there: walkLinksSync then judges a path by its text alone. */
const NO_LINKS: LinkFsSync = { isLink: () => null, readlink: (path) => path }

/**
 * Whether `path` names, by its text, a share or a device outside `projects`; always false off
 * Windows. realpath of such a path makes Windows contact the host and hand it the user's NTLM
 * credentials (src/main/remote-links.ts), so it is asked first. A Project may itself lie on a share:
 * its root counts as written and, for one on a mapped drive, as its real path, which is a UNC path.
 * A link inside a Project that leads to a share is not looked for here.
 */
function offTheMachine(path: string, projects: readonly { readonly path: string }[]): boolean {
  const outside = (roots: readonly string[]): boolean => walkLinksSync(path, roots, { paths: nativePath, links: NO_LINKS }) === 'remote'
  return outside(projects.map((project) => project.path)) && outside(projects.flatMap((project) => real(project.path) ?? []))
}

/** The real path of `path` when it lies inside (or is) the root of one of `projects`; null otherwise. */
export function realInsideProjects(path: string, projects: readonly { readonly path: string }[]): string | null {
  if (offTheMachine(path, projects)) return null
  const target = real(path)
  if (target === null) return null
  const inside = projects.some((project) => {
    const root = real(project.path)
    if (root === null) return false
    return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
  })
  return inside ? target : null
}

/** The real path of a folder that exists; null when it does not or cannot be read. */
function realExisting(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

/**
 * The real path of `path` when it exists and is the root of one of `projects` or one of the git
 * worktrees `worktrees` lists for a root that holds it; null otherwise. Unlike realInsideProjects,
 * a folder that is merely inside a Project, or a path that does not exist, does not pass: Claude
 * Code names its folders after a path with every `/` turned into `-`, so a missing `<root>/evil`
 * shares its folder with `<root>-evil`, which lies outside the Project (worfy-link ticket 32).
 * A worktree outside every root is not asked for: it is outside the Projects, as for insideProjects.
 */
export async function realProjectRoot(
  path: string,
  projects: readonly { readonly path: string }[],
  worktrees: (root: string) => Promise<readonly string[]>,
): Promise<string | null> {
  const target = realExisting(path)
  if (target === null) return null
  const roots = projects.flatMap((project) => {
    const root = realExisting(project.path)
    return root === null ? [] : [root]
  })
  if (roots.includes(target)) return target
  for (const root of roots) {
    if (!target.startsWith(root.endsWith(sep) ? root : root + sep)) continue
    for (const worktree of await worktrees(root)) if (realExisting(worktree) === target) return target
  }
  return null
}

/**
 * For a call from outside this Machine's screen, throws unless `path` is the root of a Project of
 * the list not local to this Machine, or one of its worktrees (realProjectRoot), and answers its real path, as insideProjects
 * does. For the handlers whose root names Claude home folders. A path outside every Project gets
 * the refusal of insideProjects. A window's call passes untouched.
 */
export async function projectRootOf(
  event: { readonly sender?: unknown },
  path: string,
  projects: () => readonly ListedProject[],
  worktrees: (root: string) => Promise<readonly string[]>,
  what: string,
): Promise<string> {
  if (!isRemoteCall(event)) return path
  insideProjects(event, path, projects, what)
  const checked = await realProjectRoot(path, sharedOnly(projects()), worktrees)
  if (checked === null) throw new Error(`${what} ${path} is neither the root of a Project of this Machine nor one of its worktrees; a Linked machine asks for the Sessions of those only`)
  return checked
}

/**
 * For a call from outside this Machine's screen, throws unless `path` lies inside a Project of
 * the list that is not local to this Machine (`localOnly`, below), and answers its real path: the caller uses that one, so a link swapped in after the
 * check does not lead elsewhere. A window's call passes untouched, with `path` as it came.
 * `what` names the path in the refusal.
 */
export function insideProjects(event: { readonly sender?: unknown }, path: string, projects: () => readonly ListedProject[], what: string): string {
  if (!isRemoteCall(event)) return path
  const checked = realInsideProjects(path, sharedOnly(projects()))
  if (checked === null) throw new Error(`${what} ${path} is outside the Projects of this Machine; a Linked machine works only inside them`)
  return checked
}

// ── Projects local to this Machine (worfy-onboarding ticket 11) ──────────────────────────────────
// A Project with `localOnly` (src/main/projects/store.ts; the Demo project) does not exist for a
// Linked machine: its root is no Project root for insideProjects and projectRootOf, the link adapter
// refuses a call that names it before the handler runs, and the `project` client of a connection
// does not pass on an event that names it (ipc-adapter.ts). A Session names the Project its folder
// lies in.

/** A Project of the list as the checks above read it. */
export interface ListedProject {
  readonly path: string
  readonly localOnly?: boolean
}

/** A Project local to this Machine, as the refusal names it. */
export interface LocalProject {
  readonly id: string
  readonly name: string
  readonly path: string
}

/** The answer to a Linked machine that names a Project local to this Machine. */
export const localProjectRefusal = (projectName: string): string => `${projectName} is local to this Machine`

/** The Projects of `projects` a Linked machine may reach. */
function sharedOnly<T extends ListedProject>(projects: readonly T[]): readonly T[] {
  return projects.filter((project) => project.localOnly !== true)
}

let localProjects: () => readonly LocalProject[] = () => []
let sessionFolder: (sessionId: string) => string | null = () => null

/**
 * Where the Projects local to this Machine come from: src/main/ipc/projects.ts names its store when
 * it loads. Until then there are none, so a test of the link without that module reads no store.
 */
export function setLocalProjects(source: () => readonly LocalProject[]): void {
  localProjects = source
}

/** Where the folder of a live Session comes from (null: no such Session): src/main/ipc/agent.ts names its registry. */
export function setSessionFolders(source: (sessionId: string) => string | null): void {
  sessionFolder = source
}

let errorMasking: (input: unknown, error: string) => string = (_input, error) => error

/** What masks the error of a Linked machine's call (worfy-polish ticket 290): src/main/ipc/agent.ts names its registry, before any call is answered. */
export function setErrorMasking(source: (input: unknown, error: string) => string): void {
  errorMasking = source
}

/** The words of an error of a call from a Linked machine with `input`, as that machine gets them (errorTextForLinked, src/main/agent/client-events.ts). */
export const errorForLinked = (input: unknown, error: string): string => errorMasking(input, error)

/**
 * The Project local to this Machine whose root holds `path`; null when none. A relative path is
 * taken from main's working folder, as the handlers that get it (fs, `git -C`) take it. The path is
 * judged in both forms a handler may take it in: as given, where a `..` after a symbolic link leads
 * where the link's target leads (realpath, the kernel, `git -C`), and normalised as text first
 * (path.resolve(), as pipeline.ts and checks.ts do). Either one inside the Project names it.
 */
export function localProjectOf(path: string): LocalProject | null {
  if (path === '') return null
  const local = localProjects()
  if (local.length === 0) return null
  const forms = [isAbsolute(path) ? path : process.cwd() + sep + path, resolve(path)]
  return local.find((project) => forms.some((form) => realInsideProjects(form, [project]) !== null)) ?? null
}

/** The keys a call input or an event payload carries a folder of this Machine in (cwd, Project root, file). */
const PATH_KEYS = ['path', 'root', 'cwd', 'project', 'folder', 'file', 'workflowFolder'] as const

/** The Workflow folder a connection draft names (`draft.profile.workflow.folder`, projects.connect.write); undefined when none. */
function draftWorkflowFolder(fields: Record<string, unknown>): unknown {
  const draft = fields.draft
  if (typeof draft !== 'object' || draft === null) return undefined
  const profile = (draft as Record<string, unknown>).profile
  if (typeof profile !== 'object' || profile === null) return undefined
  const workflow = (profile as Record<string, unknown>).workflow
  if (typeof workflow !== 'object' || workflow === null) return undefined
  return (workflow as Record<string, unknown>).folder
}

/** The project label in a store name `canvas.<project label>` of the worfy-image:// protocol (src/shared/images.ts); undefined for any other. */
function canvasStoreLabel(store: unknown): string | undefined {
  if (typeof store !== 'string' || !store.startsWith(`${CANVAS_IMAGES_STORE}.`)) return undefined
  return store.slice(CANVAS_IMAGES_STORE.length + 1)
}

/**
 * The Project local to this Machine that a call input or an event payload of `channel` names; null
 * when none. It names one by its `projectId`, by `id` on a `projects.*` channel (the Project id
 * there), by its project label — the hash that ends its id — as `projectLabel` (cards.file) or in the
 * store name `canvas.<project label>` on an `images.*` channel (images.file), by a `sessionId` of a Session whose folder lies in its root, or by a path inside its root
 * under one of PATH_KEYS or as the Workflow folder of a connection draft. Apart from that draft
 * folder only the top level of the object is read; a path nested deeper is left to the handler's
 * insideProjects.
 */
export function localProjectIn(channel: string, value: unknown): LocalProject | null {
  if (typeof value !== 'object' || value === null) return null
  const local = localProjects()
  if (local.length === 0) return null
  const fields = value as Record<string, unknown>
  const ids = [fields.projectId, channel.startsWith('projects.') ? fields.id : undefined].filter((id) => typeof id === 'string')
  const named = local.find((project) => ids.includes(project.id))
  if (named !== undefined) return named
  // A file of a Card or a Canvas image is asked for by project label: the Project that ends with it.
  const labels = [fields.projectLabel, channel.startsWith('images.') ? canvasStoreLabel(fields.store) : undefined].filter((label) => typeof label === 'string')
  const labelled = local.find((project) => {
    const label = projectLabelOf(project.id)
    return label !== null && labels.includes(label)
  })
  if (labelled !== undefined) return labelled
  const folder = typeof fields.sessionId === 'string' ? sessionFolder(fields.sessionId) : null
  const paths = [folder, ...PATH_KEYS.map((key) => fields[key]), draftWorkflowFolder(fields)]
  for (const path of paths) {
    if (typeof path !== 'string') continue
    const inside = localProjectOf(path)
    if (inside !== null) return inside
  }
  return null
}

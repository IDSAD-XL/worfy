import type { MouseEvent, ReactNode } from 'react'
import { failureReason } from '../../../shared/ipc/channels'
import { FILE_MISSING } from '../../../shared/ipc/shell'
import { evidenceCommitOf, evidenceSummary } from '../../../shared/workflow/evidence'
import type { EvidenceItem, EvidenceLine, Ticket } from '../../../shared/workflow/types'
import { invoke } from '../../ipc'
import { useFileElsewhere } from '../../machines/useFileElsewhere'
import { classifyLink } from '../../markdown/links'
import { StatusChip, type Status } from '../../theme/primitives'
import { showRevealed } from '../../toast/revealed'
import { dismissToast, showToast } from '../../toast/toasts'
import { evidenceRepoOf, type EvidenceRepo } from '../../workflow/pr-url'
import { useWorkflow } from '../../workflow/useWorkflow'
import { useProjectRepos } from '../badges/use-checks'
import { evidencePathOf, previewKindOf } from './evidence-files'
import { EvidencePreview, ShownFile, type EvidenceFile } from './EvidencePreview'
import { linkFolderOf, type TicketText } from './ticket-text'
import '../badges/evidence.css'

// The Evidence matrix of a focused Ticket (worfy-evidence ticket 06), above its text (TicketBody.tsx) in a tile
// of focus mode: the title «Evidence · n of m verified», a row per checkbox item of the done section — its
// number, the start of its text and its state, «Verified», «Not verified: <reason>» or «Failed» — and under
// it the item's Evidence lines: kind and verdict, platform and copy, the short SHA, the ref. The states come
// with the Ticket from main (shared/workflow/evidence.ts).
//
// The links open the source itself, through main: the SHA `<repoUrl>/commit/<sha>`, `PR #N` `<repoUrl>/pull/<N>`,
// an https:// URL as it is — all with `shell.openExternal`; without the repository's page (`repoUrl` null)
// the SHA and the PR are text. So they are for a Ticket of another repository of the Project than the root's, and their
// tooltip names it (evidenceRepoOf of workflow/pr-url.ts, worfy-polish ticket 471). A path in backticks (a screenshot, a text file) resolves from the Ticket file's
// folder and opens in the system's default program with `shell.openInEditor`; on a Linked machine it shows
// "File is on <Machine>" instead, as the Ticket's own links do. Under a `screenshot` or `video` line whose file
// lies in `<epic>/evidence/` the matrix shows it too (EvidencePreview.tsx, worfy-evidence ticket 12): a thumbnail
// that opens over the window, a clip that plays in place; not in a window on a Linked machine. The files are those of the
// main branch commit the lines were read from (`commit`; worfy-results ticket 04), so a Project folder that lags behind
// main still shows them. The file that opens outside is the one on the disk all the same: when it is not there, or
// differs from the one shown, a toast says so (openEvidenceFile, worfy-polish ticket 415). worfy checks no link against
// its source: it does not ask whether a CI run is green (spec of the Epic, decided without the owner, item 6). A Ticket
// without checkbox items has no matrix.

/** What the ref of an Evidence line opens. */
type RefTarget = { kind: 'external'; url: string; label: string } | { kind: 'file'; path: string; label: string } | { kind: 'text'; label: string; title?: string }

const PR = /^PR #(\d+)$/
/** Only https://: a ref is proof someone looks up, and F-SPEC draws an http:// one as text (markdown links take http:// too since worfy-polish ticket 101). */
const URL_REF = /^https:\/\/\S+$/i
/** A path in backticks: one word, with a folder or an extension, so `pnpm` alone stays a command. */
const PATH_REF = /^`([^`\s]+)`$/

const page = (repoUrl: string): string => repoUrl.replace(/\/+$/, '')

/**
 * The target of a ref: `PR #N` on the repository's page, an https:// address as it is, a path in backticks
 * relative to `baseDir` (the Ticket file's folder, relative to the Project root, as classifyLink takes it);
 * anything else — a command with its exit code, an http:// address, a path before the file is read — is text.
 */
function refTarget(ref: string, { repoUrl, elsewhere }: EvidenceRepo, baseDir: string | undefined): RefTarget {
  const pr = PR.exec(ref)
  if (pr) return repoUrl === null ? { kind: 'text', label: ref, ...(elsewhere === null ? {} : { title: `${ref} of ${elsewhere}` }) } : { kind: 'external', url: `${page(repoUrl)}/pull/${pr[1]}`, label: ref }
  if (URL_REF.test(ref)) {
    const link = classifyLink(ref)
    return link.kind === 'external' ? { kind: 'external', url: link.url, label: ref } : { kind: 'text', label: ref }
  }
  const path = PATH_REF.exec(ref)?.[1]
  if (path !== undefined && /[./\\]/.test(path)) {
    const link = baseDir === undefined ? null : classifyLink(path, baseDir)
    return link?.kind === 'file' ? { kind: 'file', path: link.path, label: path } : { kind: 'text', label: path }
  }
  return { kind: 'text', label: ref }
}

/** The commit page of `sha`; null without the repository's page. */
const commitUrl = (repoUrl: string | null, sha: string): string | null => (repoUrl === null ? null : `${page(repoUrl)}/commit/${sha}`)

const STATE: Record<EvidenceItem['state'], Status> = { verified: 'ready', 'not-verified': 'working', failed: 'blocked' }

function stateLabel(item: Pick<EvidenceItem, 'state' | 'reason'>): string {
  switch (item.state) {
    case 'verified':
      return 'Verified'
    case 'failed':
      return 'Failed'
    case 'not-verified':
      return item.reason ? `Not verified: ${item.reason}` : 'Not verified'
  }
}

/** `<platform> <copy>` of a line; the platform alone without a copy; null for neither (a commit, a review). */
function machineOf(line: Pick<EvidenceLine, 'platform' | 'copy'>): string | null {
  if (line.platform === '-') return null
  return line.copy === '-' ? line.platform : `${line.platform} ${line.copy}`
}

/** The one toast of a file opened outside: the next file opened replaces it or takes it away. */
const OPEN_TOAST = 'evidence-file'

/** It stays until closed, as an `error` does: the app that opened the file is in front of the window. */
const tellOpen = (text: string): void => {
  showToast({ kind: 'error', key: OPEN_TOAST, text, testId: OPEN_TOAST })
}

/**
 * Opens `path` of the Project folder in the system's default program and says what a person must know: why it did not
 * open, or that it differs from the file shown. `commit` is the main branch commit the matrix reads, null
 * for the folder; `shown` the address of the preview's file (evidenceFileAt), null for a file with no preview.
 */
async function openEvidenceFile(projectId: string, path: string, commit: string | null, shown: string | null): Promise<void> {
  const name = path.split(/[\\/]/).at(-1) ?? path
  dismissToast(OPEN_TOAST)
  const result = await invoke('shell.openInEditor', { projectId, path })
  if (!result.ok) {
    const reason = failureReason('shell.openInEditor', result.error)
    // A Project removed from worfy meanwhile: main's reason holds its id, which says nothing to a person.
    if (reason.includes(`id ${projectId}`)) tellOpen(`${name} could not be opened: the Project is no longer in worfy`)
    else if (!reason.endsWith(FILE_MISSING)) tellOpen(`${name} could not be opened: ${reason}`)
    else if (commit === null) tellOpen(`${name} is not in the Project folder.`)
    else tellOpen(`${name} is not in the Project folder, which seems to lag behind the main branch. Pull the main branch there, then open the file again.`)
    return
  }
  if (result.value.revealedIn !== undefined) showRevealed(result.value.revealedIn)
  if (commit === null || shown === null || result.value.outcome === 'cancelled') return
  const differs = await invoke('images.differsOnDisk', { url: shown })
  if (!differs.ok) console.error('images.differsOnDisk failed:', differs.error)
  else if (differs.value) tellOpen(`${name} in the Project folder differs from the one shown here, which comes from the main branch. If the folder lags behind, pull the main branch there.`)
}

/** A line by its kind and ref, and which of those alike it is: a line added above it, in any item, leaves it the same. */
function lineKey(lines: readonly EvidenceLine[], at: number): string {
  const alike = (line: EvidenceLine) => line.kind === lines[at]!.kind && line.ref === lines[at]!.ref
  return `${lines[at]!.kind} ${lines[at]!.ref} ${lines.slice(0, at).filter(alike).length}`
}

function Link({ href, title, onOpen, testId, children }: { href: string; title: string; onOpen: () => void; testId: string; children: ReactNode }) {
  const onClick = (event: MouseEvent) => {
    // The window itself never navigates: the link always leaves through main.
    event.preventDefault()
    onOpen()
  }
  return (
    <a href={href} title={title} onClick={onClick} data-testid={testId}>
      {children}
    </a>
  )
}

export interface EvidenceMatrixProps {
  projectId: string
  /** The Ticket's epic: the ref of a screenshot or a clip resolves from `<epic>/issues/` to the file below the Tickets root. */
  epic: string
  items: readonly EvidenceItem[]
  /** The page of the Ticket's repository (`https://github.com/<owner>/<repo>`), by evidenceRepoOf; null without one. */
  repoUrl: string | null
  /** Whose the SHAs and the PRs are when the page is not known because the Ticket is of another repository (evidenceRepoOf). */
  elsewhere?: string | null
  /** The Ticket file's folder relative to the Project root; undefined until the file is read. */
  baseDir: string | undefined
  /**
   * The main branch commit the Evidence lines were read from (evidenceCommitOf of the workflow model's source): the
   * previews show the files of that commit. Null or left out: the model was read from the folder, and so are the files.
   */
  commit?: string | null
}

export function EvidenceMatrix({ projectId, epic, items, repoUrl, elsewhere = null, baseDir, commit = null }: EvidenceMatrixProps) {
  const file = useFileElsewhere()
  if (!items.length) return null
  const { verified, total } = evidenceSummary(items)

  const openExternal = (url: string) => {
    void invoke('shell.openExternal', { url }).then((result) => {
      if (!result.ok) console.error('shell.openExternal failed:', result.error)
    })
  }
  const openFile = (path: string, shown: string | null) => {
    // In a window on a Linked machine the file lies there: the toast instead of its program.
    if (file.elsewhere) {
      file.show()
      return
    }
    void openEvidenceFile(projectId, path, commit, shown)
  }

  const sha = (line: EvidenceLine) => {
    const short = line.sha.slice(0, 7)
    const url = commitUrl(repoUrl, line.sha)
    return url === null ? (
      <span title={elsewhere === null ? line.sha : `${line.sha} of ${elsewhere}`}>{short}</span>
    ) : (
      <Link href={url} title={url} onOpen={() => openExternal(url)} testId="evidence-sha">
        {short}
      </Link>
    )
  }
  /** The file under a screenshot or video line that main serves, and how it shows; null for any other line. */
  const previewOf = (line: EvidenceLine) => {
    const target = refTarget(line.ref, { repoUrl, elsewhere }, baseDir)
    if (target.kind !== 'file') return null
    const kind = previewKindOf(line.kind, target.path)
    const evidencePath = evidencePathOf(epic, target.label)
    return kind === null || evidencePath === null ? null : { kind, evidencePath, path: target.path, label: target.label }
  }
  /** The ref of a line; `shown` is the address its preview shows, null without one. */
  const ref = (line: EvidenceLine, shown: string | null) => {
    const target = refTarget(line.ref, { repoUrl, elsewhere }, baseDir)
    switch (target.kind) {
      case 'external':
        return (
          <Link href={target.url} title={target.url} onOpen={() => openExternal(target.url)} testId="evidence-ref">
            {target.label}
          </Link>
        )
      case 'file':
        return (
          <Link href={target.path} title={target.path} onOpen={() => openFile(target.path, shown)} testId="evidence-ref">
            {target.label}
          </Link>
        )
      case 'text':
        return <span title={target.title}>{target.label}</span>
    }
  }
  /** A line, and under it the thumbnail or the clip of its file; none on a Linked machine. */
  const lineOf = (line: EvidenceLine) => {
    const found = file.elsewhere ? null : previewOf(line)
    const draw = (shown: EvidenceFile | null) => (
      <>
        {line.kind} {line.verdict}
        {machineOf(line) === null ? null : ` · ${machineOf(line)}`}
        {' · '}
        {sha(line)}
        {' · '}
        {ref(line, shown && shown.src)}
        {line.scrub === null ? null : ` · scrub: ${line.scrub}`}
        {found && shown && <EvidencePreview projectId={projectId} commit={commit} onOpen={openFile} file={shown} {...found} />}
      </>
    )
    if (found === null) return draw(null)
    // Not keyed by the commit: a new one leaves the picture a person looks at alone.
    return (
      <ShownFile key={`${projectId}:${found.evidencePath}`} projectId={projectId} evidencePath={found.evidencePath} commit={commit}>
        {draw}
      </ShownFile>
    )
  }

  return (
    <section className="w-evidence" data-testid="evidence-matrix" aria-label="Evidence">
      <h3 className="w-evidence__title">
        Evidence · {verified} of {total} verified
      </h3>
      <ol className="w-evidence__items">
        {items.map((item) => (
            <li key={item.index} className="w-evidence__item" data-testid="evidence-item" data-index={item.index} data-state={item.state}>
              <div className="w-evidence__head">
                <span className="w-mono w-evidence__num">{item.index}</span>
                <span className="w-evidence__text" title={item.text}>
                  {item.text}
                </span>
                <span className="w-evidence__state" data-testid="evidence-state">
                  <StatusChip status={STATE[item.state]} label={stateLabel(item)} />
                </span>
              </div>
              {item.evidence.length || item.errors.length ? (
                <ul className="w-evidence__lines">
                  {item.evidence.map((line, at) => (
                    <li key={lineKey(item.evidence, at)} className="w-mono w-evidence__line" data-testid="evidence-line">
                      {lineOf(line)}
                    </li>
                  ))}
                  {item.errors.map((error) => (
                    <li key={error} className="w-mono w-evidence__line w-evidence__error">
                      {error}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
        ))}
      </ol>
    </section>
  )
}

/** The matrix of a focused Ticket: its items, its repository's page from the workflow model, the folder of its file. */
export function TicketEvidence({ projectId, root, ticket, read }: { projectId: string; root: string; ticket: Ticket; read: TicketText }) {
  const { model } = useWorkflow(root)
  const projectRepos = useProjectRepos(root)
  const repo = evidenceRepoOf(ticket, model?.repoUrl, projectRepos && { root, repos: projectRepos.repos })
  return <EvidenceMatrix projectId={projectId} epic={ticket.epic} items={ticket.evidence ?? []} {...repo} baseDir={linkFolderOf(read)} commit={evidenceCommitOf(model?.source)} />
}

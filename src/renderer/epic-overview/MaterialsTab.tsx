// The Materials tab of the Epic overview (worfy-epic-overview ticket 07; the spec's Decision, points 3 and 4, and the
// adviser's decisions on where the materials lie, on links, on empty parts named and on a Linked machine; the owner's
// yes to the link with worfy-results): every material `epic.read` found, grouped by kind — a Product Session draft, a critic review,
// an ADR, a note, a prototype, a picture, a PDF, a file of the Epic folder — one not found shown with its path and why.
//
// A material opens in place (materials.ts says how each one is shown; a markdown document is edited by section, ticket
// 12, SectionEditor.tsx; everything else is read only), through the same reader and read
// boundary as the rest of the overview, never a file read here: markdown, text and code through `epic.material`; a
// picture as an <img> of the bytes `epic.image` reads (on the Machine of the Project, as the texts are); a PDF in the
// viewer of `epic.pdf.open` — a <webview> on a partition of its own that main walls and lets attach only at the address
// of this one PDF (src/main/epic/pdf-viewer.ts), closed with the material. The viewer is this Machine's: a window of a
// Linked machine, or a PDF main refuses, keeps «Open in default app». A prototype `.html` runs live in the prototype
// viewer of Results (ticket 08; src/renderer/results/PrototypeViewer.tsx), a Dialog over the window whose walled page
// main serves with the files beside it; «Open in the default program» is the viewer's second button. What no channel
// reads — an `.ico` — opens outside through `shell.openInEditor`, with its checks; so do «Open in editor», «Open in
// browser» and «Open in default app», the fallbacks of each material. Nothing a material holds runs in the window.
//
// A material can stand beside the spec or a Ticket's full text (`tickets.read`), in two columns whose width the divider
// changes; closing a column leaves one. «Ask about this» puts the material's path into the input field of the
// conversation with the Orchestrator and shows it (ask-about.ts); nothing is sent.
//
// Under the list, the Results of the Epic (worfy-results): a row of the same tiles as the Project panel's Results, and
// «View all in Library», which opens Library on this Epic.
import { createElement, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { EpicMaterial, EpicRead } from '../../shared/ipc/epic'
import type { EpicFile } from '../../shared/ipc/epic-edit'
import { invoke, windowMachine } from '../ipc'
import { useNow } from '../limits/useLimits'
import { useFileElsewhere } from '../machines/useFileElsewhere'
import { Markdown } from '../markdown/Markdown'
import { openResult, type ResultOverlay } from '../project-panel/open-result'
import { ResultOverlayView } from '../project-panel/ResultOverlay'
import { ResultTileButton, ResultTilesLoading } from '../project-panel/Results'
import { resultsActions } from '../project-panel/results-actions'
import { readResultsAgain, useResults, useResultsFailure } from '../project-panel/results-store'
import { epicTiles } from '../project-panel/results-tiles'
import type { WorkDetail } from '../project-panel/work-sections'
import { openLibrary } from '../results/library-store'
import { PrototypeViewer } from '../results/PrototypeViewer'
import { SplitDivider } from '../session/SplitDivider'
import { LoadFailed } from '../theme/kit/Skeleton'
import { SpinnerWords } from '../theme/kit/Spinner'
import { Select } from '../theme/Select'
import { askAboutFile } from './ask-about'
import { fenced, materialFileLink, materialGroups, materialKey, materialView, namedIn, notFoundReason, type MaterialView } from './materials'
import { EditableDoc } from './SectionEditor'
import { fileLinkOf, specBody, titleOf } from './spec-text'
import './materials-tab.css'

type OverviewTicket = EpicRead['overview']['tickets'][number]

/** What stands beside the material: the spec, or the full text of one Ticket. */
type Beside = { kind: 'spec' } | { kind: 'ticket'; num: number }

/** The share of the width the left column takes when two columns open, and the least either one keeps. */
const HALF = 0.5
const LEAST = 0.25

const nn = (num: number): string => String(num).padStart(2, '0')

/** Opens a file through the shell's checks; a window of a Linked machine says the file is on that Machine instead. */
function useOpenFile(projectId: string): (path: string) => Promise<string | null> {
  const file = useFileElsewhere()
  return async (path) => {
    if (file.elsewhere) {
      file.show()
      return null
    }
    const result = await invoke('shell.openInEditor', { projectId, path })
    return result.ok ? null : result.error
  }
}

/**
 * A material as `epic.material` answers it — its text, and what the editor needs (ticket 12: the version, the unsaved
 * edit, Undo); read again when the Epic is read again.
 */
function useMaterialText(projectId: string, read: EpicRead, path: string, wanted: boolean): { file?: EpicFile; error?: string } | null {
  const epic = read.overview.header.name
  const [answer, setAnswer] = useState<{ key: string; file?: EpicFile; error?: string } | null>(null)
  const key = `${epic}\0${path}`
  useEffect(() => {
    if (!wanted) return
    let live = true
    void invoke('epic.material', { projectId, epic, path }).then((result) => {
      if (live) setAnswer(result.ok ? { key, file: result.value } : { key, error: result.error })
    })
    return () => {
      live = false
    }
  }, [projectId, epic, path, wanted, key, read])
  return answer !== null && answer.key === key ? answer : null
}

/** The bytes `epic.image` answers, as a Blob of their media type. */
function pictureBlob(picture: { mediaType: string; data: string }): Blob {
  return new Blob([Uint8Array.from(atob(picture.data), (char) => char.charCodeAt(0))], { type: picture.mediaType })
}

/**
 * A picture of the materials as `epic.image` answers it, as an object URL; read again when the Epic is read again. Each
 * URL is revoked once the next answer has replaced it on the screen, or the picture is gone.
 */
function usePicture(projectId: string, read: EpicRead, path: string): { url?: string; error?: string } | null {
  const epic = read.overview.header.name
  const [answer, setAnswer] = useState<{ key: string; url?: string; error?: string } | null>(null)
  const key = `${epic}\0${path}`
  useEffect(() => {
    let live = true
    void invoke('epic.image', { projectId, epic, path }).then((result) => {
      if (live) setAnswer(result.ok ? { key, url: URL.createObjectURL(pictureBlob(result.value)) } : { key, error: result.error })
    })
    return () => {
      live = false
    }
  }, [projectId, epic, path, key, read])
  useEffect(() => {
    const url = answer?.url
    return () => {
      if (url !== undefined) URL.revokeObjectURL(url)
    }
  }, [answer])
  return answer !== null && answer.key === key ? answer : null
}

/** A file of the materials on its way. */
function Reads({ children }: { children: ReactNode }) {
  return (
    <p className="w-eo__muted" role="status">
      <SpinnerWords>{children}</SpinnerWords>
    </p>
  )
}

/** A picture of the materials: an <img> of its bytes, which runs no script of the file (an SVG's included). */
function Picture({ projectId, read, material }: { projectId: string; read: EpicRead; material: EpicMaterial & { path: string } }) {
  const answer = usePicture(projectId, read, material.path)
  if (answer === null) return <Reads>Reading {material.shown}…</Reads>
  if (answer.error !== undefined) {
    return (
      <p className="w-eo__error" role="alert">
        {material.shown} could not be shown: {answer.error}
      </p>
    )
  }
  return <img className="w-eo-mat__picture" src={answer.url} alt={material.shown} />
}

/** What `epic.pdf.open` answers: the <webview> to draw. */
interface PdfPage {
  token: string
  partition: string
  src: string
}

/**
 * A PDF of the materials in the viewer main walls: a <webview> on its partition at its address, with no `plugins`
 * attribute (main refuses one that has it). The viewer is closed when the material closes or the PDF opens again; one
 * main answers after that is closed at once. A window of a Linked machine asks for none: the viewer is this Machine's.
 *
 * A PDF opened anew starts on its first page, so it opens again only when its file changed (`version`), not at each read
 * of the Epic; one that could not be opened is asked for again at the next read (worfy-polish ticket 541).
 */
function PdfView({ projectId, read, material }: { projectId: string; read: EpicRead; material: EpicMaterial & { path: string } }) {
  const epic = read.overview.header.name
  const { elsewhere } = useFileElsewhere()
  const [state, setState] = useState<{ page?: PdfPage; error?: string } | null>(null)
  const refused = useRef(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (refused.current) setAttempt((count) => count + 1)
  }, [read])
  useEffect(() => {
    if (elsewhere) return
    let live = true
    let opened: string | null = null
    void invoke('epic.pdf.open', { projectId, epic, path: material.path }).then((result) => {
      if (!result.ok) {
        if (!live) return
        refused.current = true
        setState({ error: result.error })
        return
      }
      opened = result.value.token
      if (live) setState({ page: result.value })
      // Closed before main answered: main stops serving the PDF at once.
      else void invoke('epic.pdf.close', { token: opened })
    })
    return () => {
      live = false
      refused.current = false
      setState(null)
      if (opened !== null) void invoke('epic.pdf.close', { token: opened })
    }
  }, [projectId, epic, material.path, material.version, elsewhere, attempt])
  if (elsewhere) return <p className="w-eo__muted">worfy draws a PDF on the Machine it lies on: this one lies on the Linked machine.</p>
  if (state === null) return <p className="w-eo__muted" role="status">Opening {material.shown}…</p>
  if (state.page === undefined) {
    return (
      <p className="w-eo__error" role="alert">
        {material.shown} could not be shown here: {state.error}. «Open in default app» opens it outside.
      </p>
    )
  }
  return createElement('webview', { key: state.page.token, partition: state.page.partition, src: state.page.src, className: 'w-eo-mat__pdf', title: material.shown, 'data-testid': 'material-pdf' })
}

/**
 * A prototype `.html` of the materials (ticket 08): it runs in the prototype viewer of Results, a Dialog over the window
 * (src/renderer/results/PrototypeViewer.tsx), opened with the material and again by «Run the prototype». The viewer is
 * this Machine's; a window of a Linked machine names that Machine, and main fetches the prototype from there.
 */
function PrototypeView({ projectId, read, material, onOpenOutside }: { projectId: string; read: EpicRead; material: EpicMaterial & { path: string }; onOpenOutside: () => void }) {
  const [running, setRunning] = useState(true)
  const stop = useCallback(() => setRunning(false), [])
  const name = material.path.split(/[/\\]/u).pop() ?? material.shown
  return (
    <>
      <p className="w-eo__muted">The prototype runs inside worfy, in the prototype viewer: its page has no storage and no API of worfy, and reaches the network over https only.</p>
      <button type="button" className="w-action" onClick={() => setRunning(true)}>
        Run the prototype
      </button>
      {running ? <PrototypeViewer projectId={projectId} material={{ epic: read.overview.header.name, path: material.path }} name={name} machine={windowMachine()} onClose={stop} onOpenOutside={onOpenOutside} /> : null}
    </>
  )
}

/** The body of an open material: drawn in place, or why it opens outside. */
function MaterialBody({ projectId, read, material, view, onOpenOutside }: { projectId: string; read: EpicRead; material: EpicMaterial & { path: string }; view: MaterialView; onOpenOutside: () => void }) {
  const wanted = view.as === 'markdown' || view.as === 'code' || view.as === 'text'
  const answer = useMaterialText(projectId, read, material.path, wanted)
  const fileLink = useMemo(() => materialFileLink(read.materials, material.path), [read.materials, material.path])

  if (view.as === 'picture') return <Picture projectId={projectId} read={read} material={material} />
  if (view.as === 'pdf') return <PdfView projectId={projectId} read={read} material={material} />
  if (view.as === 'outside') return <p className="w-eo__muted">This picture opens in the default app: worfy does not draw its kind here.</p>
  if (view.as === 'prototype') return <PrototypeView key={material.path} projectId={projectId} read={read} material={material} onOpenOutside={onOpenOutside} />
  if (answer === null) {
    return <Reads>Reading {material.shown}…</Reads>
  }
  if (answer.error !== undefined) {
    return (
      <p className="w-eo__error" role="alert">
        {material.shown} could not be read: {answer.error}
      </p>
    )
  }
  const text = answer.file?.text ?? ''
  // A markdown document is edited in place by section (ticket 12); text and code stay read only.
  if (view.as === 'markdown') return answer.file === undefined ? null : <EditableDoc file={answer.file} render={(part) => <Markdown text={part} projectId={projectId} fileLink={fileLink} />} />
  return <Markdown text={fenced(text, view.as === 'code' ? view.language : '')} projectId={projectId} fileLink={fileLink} />
}

/** The fallbacks of a material: how it opens outside worfy, by what it is. */
function fallbacks(view: MaterialView): string[] {
  if (view.as === 'prototype') return ['Open in browser', 'Open in editor']
  if (view.as === 'outside' || view.as === 'picture' || view.as === 'pdf') return ['Open in default app']
  return ['Open in editor']
}

interface ViewerProps {
  projectId: string
  read: EpicRead
  material: EpicMaterial & { path: string }
  beside: Beside | null
  onBeside: (beside: Beside | null) => void
  onClose: () => void
}

/** One open material: its name, its actions, and its body in place. */
function MaterialViewer({ projectId, read, material, beside, onBeside, onClose }: ViewerProps) {
  const view = materialView(material.path)
  const openFile = useOpenFile(projectId)
  const [problem, setProblem] = useState<string | null>(null)
  const hasSpec = read.spec !== null && read.overview.spec !== null
  const tickets = read.overview.tickets
  const say = (outcome: Promise<string | null>) => void outcome.then(setProblem)
  return (
    <section className="w-eo-mat__viewer" aria-labelledby="w-eo-mat-open" data-testid="material-viewer">
      <div className="w-eo-mat__viewer-head">
        <h2 id="w-eo-mat-open" className="w-eo-mat__name w-mono">
          {material.shown}
        </h2>
        <div className="w-eo-mat__actions">
          {hasSpec ? (
            <button type="button" className="w-action" aria-pressed={beside?.kind === 'spec'} onClick={() => onBeside({ kind: 'spec' })}>
              Beside the spec
            </button>
          ) : null}
          {tickets.length > 0 ? (
            <Select
              className="w-eo-mat__select"
              aria-label="Beside a Ticket"
              value={beside?.kind === 'ticket' ? String(beside.num) : ''}
              options={[{ value: '', label: 'Beside a Ticket…' }, ...tickets.map((ticket) => ({ value: String(ticket.num), label: `${nn(ticket.num)} ${titleOf(ticket)}` }))]}
              onChange={(value) => onBeside(value === '' ? null : { kind: 'ticket', num: Number(value) })}
            />
          ) : null}
          <button type="button" className="w-action" onClick={() => say(askAboutFile(projectId, material.path))} title="Put the path of this file into the input field of the conversation with the Orchestrator; nothing is sent">
            Ask about this
          </button>
          {fallbacks(view).map((label) => (
            <button key={label} type="button" className="w-action" onClick={() => say(openFile(material.path))}>
              {label}
            </button>
          ))}
          <button type="button" className="w-action" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      {problem === null ? null : (
        <p className="w-eo__error w-eo-mat__problem" role="alert">
          {problem}
        </p>
      )}
      <div className="w-eo-mat__body" data-testid="material-body">
        <MaterialBody projectId={projectId} read={read} material={material} view={view} onOpenOutside={() => say(openFile(material.path))} />
      </div>
    </section>
  )
}

/** The full text of one Ticket of the Epic, from the same source as the overview. */
function TicketText({ projectId, read, ticket }: { projectId: string; read: EpicRead; ticket: OverviewTicket }) {
  const epic = read.overview.header.name
  const [answer, setAnswer] = useState<{ num: number; text?: string; error?: string } | null>(null)
  useEffect(() => {
    let live = true
    void invoke('tickets.read', { projectId, epic, num: ticket.num, slug: ticket.slug }).then((result) => {
      if (live) setAnswer(result.ok ? { num: ticket.num, text: result.value.text } : { num: ticket.num, error: result.error })
    })
    return () => {
      live = false
    }
  }, [projectId, epic, ticket.num, ticket.slug, read])
  const fileLink = useMemo(() => fileLinkOf(read.materials, epic, `issues/${nn(ticket.num)}-${ticket.slug}.md`), [read.materials, epic, ticket.num, ticket.slug])
  if (answer === null || answer.num !== ticket.num) return <Reads>Reading Ticket {nn(ticket.num)}…</Reads>
  if (answer.error !== undefined) return <p className="w-eo__error" role="alert">Ticket {nn(ticket.num)} could not be read: {answer.error}</p>
  return <Markdown text={answer.text ?? ''} projectId={projectId} fileLink={fileLink} />
}

/** The column beside the material: the spec, or a Ticket's text. */
function BesideColumn({ projectId, read, beside, share, onClose }: { projectId: string; read: EpicRead; beside: Beside; share: number; onClose: () => void }) {
  const ticket = beside.kind === 'ticket' ? read.overview.tickets.find((each) => each.num === beside.num) : undefined
  const name = beside.kind === 'spec' ? 'Spec' : `Ticket ${nn(beside.num)}`
  const specLink = useMemo(() => fileLinkOf(read.materials, read.overview.header.name, 'spec.md'), [read.materials, read.overview.header.name])
  let body: ReactNode
  if (beside.kind === 'spec') body = read.spec === null || read.overview.spec === null ? <p className="w-eo__muted">This Epic has no spec.md.</p> : <Markdown text={specBody(read.spec, read.overview.spec)} projectId={projectId} fileLink={specLink} />
  else body = ticket === undefined ? <p className="w-eo__muted">The Epic has no Ticket {nn(beside.num)}.</p> : <TicketText projectId={projectId} read={read} ticket={ticket} />
  return (
    <section className="w-eo-mat__column" aria-label={name} style={{ flexBasis: `${Math.round(share * 1000) / 10}%` }}>
      <div className="w-eo-mat__viewer-head">
        <h2 className="w-eo-mat__name">
          {name}
          {ticket === undefined ? null : <span className="w-eo__muted"> {ticket.title}</span>}
        </h2>
        <div className="w-eo-mat__actions">
          <button type="button" className="w-action" aria-label={`Close the ${beside.kind === 'spec' ? 'spec' : 'Ticket'} column`} onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <div className="w-eo-mat__body">{body}</div>
    </section>
  )
}

/** The materials by kind; a found one is a button that opens it in place. */
function MaterialList({ materials, onOpen }: { materials: readonly EpicMaterial[]; onOpen: (material: EpicMaterial) => void }) {
  const groups = materialGroups(materials)
  if (groups.length === 0) {
    return (
      <p className="w-eo__muted" data-testid="materials-none">
        No materials: no link of the spec or a Ticket names a file, and the Epic folder holds no other file.
      </p>
    )
  }
  return (
    <>
      {groups.map((group) => (
        <section key={group.kind} className="w-eo-mat__group" aria-labelledby={`w-eo-mat-${group.kind}`} data-testid="material-group">
          <h2 id={`w-eo-mat-${group.kind}`} className="w-eo__h">
            {group.heading} <span className="w-eo-mat__count">{group.materials.length}</span>
          </h2>
          <ul className="w-eo-mat__list">
            {group.materials.map((material) =>
              material.found && material.path !== null ? (
                <li key={materialKey(material)} className="w-eo-mat__item" data-testid="material">
                  <button type="button" className="w-link w-mono w-eo-mat__open" onClick={() => onOpen(material)}>
                    {material.shown}
                  </button>
                  {namedIn(material) === '' ? null : <span className="w-eo-mat__from w-eo__muted">{namedIn(material)}</span>}
                </li>
              ) : (
                <li key={materialKey(material)} className="w-eo-mat__item" data-testid="material-missing">
                  <span className="w-mono">{material.shown}</span> <span className="w-eo-mat__missing">not found</span>
                  <span className="w-eo-mat__from w-eo__muted">
                    {notFoundReason(material)}
                    {namedIn(material) === '' ? '' : ` ${namedIn(material)}.`}
                  </span>
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
    </>
  )
}

/** The Results of the Epic as a row of tiles, and «View all in Library» on the Epic. */
function EpicResults({ projectId, epic, onDetail }: { projectId: string; epic: string; onDetail: (detail: WorkDetail) => void }) {
  const results = useResults(projectId)
  const failure = useResultsFailure(projectId)
  const now = useNow()
  const elsewhere = useFileElsewhere()
  const actions = useMemo(() => resultsActions(projectId), [projectId])
  const [overlay, setOverlay] = useState<ResultOverlay | null>(null)
  const tiles = results === null ? [] : epicTiles(results, epic)
  return (
    <section className="w-eo-mat__group" aria-labelledby="w-eo-mat-results" data-testid="epic-results">
      <div className="w-eo-mat__results-head">
        <h2 id="w-eo-mat-results" className="w-eo__h">
          Results of this Epic
        </h2>
        <button type="button" className="w-link" onClick={() => openLibrary(projectId, 'all', epic)}>
          View all in Library
        </button>
      </div>
      {results === null && failure !== null ? (
        <LoadFailed text="The Results were not read" reason={failure} onRetry={() => readResultsAgain(projectId)} />
      ) : results === null ? (
        <ResultTilesLoading count={3} className="w-eo-mat__tiles" testId="epic-results-loading" />
      ) : tiles.length === 0 ? (
        <p className="w-eo__muted">No Results of this Epic yet.</p>
      ) : (
        <ul className="w-eo-mat__tiles">
          {tiles.map((tile) => (
            <li key={tile.result.id}>
              <ResultTileButton projectId={projectId} tile={tile} now={now} onOpen={() => openResult(tile.result, { projectId, now, actions, elsewhere, openDetail: onDetail, showOverlay: setOverlay })} />
            </li>
          ))}
        </ul>
      )}
      {overlay === null ? null : <ResultOverlayView overlay={overlay} projectId={projectId} actions={actions} onClose={() => setOverlay(null)} />}
    </section>
  )
}

/** The Materials tab of the overview of one Epic, as read. */
export function MaterialsTab({ projectId, read }: { projectId: string; read: EpicRead }) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [beside, setBeside] = useState<Beside | null>(null)
  const [share, setShare] = useState(HALF)
  const [detail, setDetail] = useState<WorkDetail | null>(null)
  // The open material as the latest read has it: one gone since is closed.
  const material = openKey === null ? undefined : read.materials.find((each): each is EpicMaterial & { path: string } => each.found && each.path !== null && materialKey(each) === openKey)
  const close = () => {
    setOpenKey(null)
    setBeside(null)
  }

  if (detail !== null) {
    return (
      <div className="w-eo-mat" data-testid="epic-overview-materials">
        <button type="button" className="w-link" onClick={() => setDetail(null)}>
          ← Materials
        </button>
        <h2 className="w-eo-mat__name">{detail.title}</h2>
        {detail.body}
      </div>
    )
  }
  if (material === undefined) {
    return (
      <div className="w-eo-mat" data-testid="epic-overview-materials">
        <MaterialList
          materials={read.materials}
          onOpen={(each) => {
            setOpenKey(materialKey(each))
            setBeside(null)
          }}
        />
        <EpicResults projectId={projectId} epic={read.overview.header.name} onDetail={setDetail} />
      </div>
    )
  }
  // One tree for one column and two: the material's column keeps its place, so it is not read again when a column
  // opens or closes beside it.
  const two = beside !== null
  return (
    <div className="w-eo-mat w-eo-mat--open" data-testid="epic-overview-materials">
      <div className="w-eo-mat__columns" data-testid={two ? 'materials-columns' : undefined}>
        {two ? <BesideColumn projectId={projectId} read={read} beside={beside} share={share} onClose={() => setBeside(null)} /> : null}
        {two ? <SplitDivider share={share} min={LEAST} reset={HALF} onMove={setShare} onCommit={setShare} label="Width of the columns" title="Drag to change the width of the columns; double-click for half and half" /> : null}
        <div className={two ? 'w-eo-mat__column w-eo-mat__column--material' : 'w-eo-mat__column w-eo-mat__column--material w-eo-mat__column--alone'}>
          <MaterialViewer projectId={projectId} read={read} material={material} beside={beside} onBeside={setBeside} onClose={close} />
        </div>
      </div>
    </div>
  )
}

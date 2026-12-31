// The Epic overview (worfy-epic-overview ticket 05, ADR-0123): one Epic over the whole main area — variant B of
// docs/product/epic-overview/prototype-epic-overview.html. A header (the tag Epic, the name, the title, the stage, the
// progress, «Spec accepted <date>», where it was read from) and five tabs of the kit: Overview, Spec, Tickets,
// Materials, Work. Tickets is ticket 06's (TicketsTab.tsx), Materials ticket 07's (MaterialsTab.tsx), Work ticket 09's (WorkTab.tsx).
//
// The view reads the Epic only through the channel `epic.read` (src/shared/ipc/epic.ts: the model of ticket 02, the
// text of spec.md, the materials) and watches it with `epic.watch` while it is open; it reads no file itself. A part the
// Epic does not have is named, never hidden: no spec.md, a spec not accepted yet, no Tickets, no result, no materials.
//
// A link of the spec opens only a material the channel found, by the path main gave for it (`shell.openInEditor`);
// one the channel did not find — outside the read boundary, or no such file — is shown as «not found» and opens
// nothing (markdown/Markdown.tsx, `fileLink`). The markdown itself is the one renderer of the app, sanitised as
// everywhere.
//
// The spec and the Tickets are edited in place by section (ticket 12, SectionEditor.tsx): «Edit» on each `##` section,
// «Save» in the header in Full mode, and under it the edits whose file main no longer has (GoneEdits.tsx). The view reads again after each edit, Undo and Save.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type Ref } from 'react'
import { failureReason } from '../../shared/ipc/channels'
import type { EpicMaterial, EpicRead } from '../../shared/ipc/epic'
import { KindIcon } from '../canvas/kind-icons'
import { invoke, subscribe } from '../ipc'
import { Markdown } from '../markdown/Markdown'
import { localDate } from '../session/format'
import { leaveReturnable, setView, useNavigation } from '../session/navigation'
import { LoadFailed, Skeleton, SkeletonLine } from '../theme/kit/Skeleton'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import { layerOf, openLayers } from '../theme/open-layers'
import { MaterialsTab } from './MaterialsTab'
import { useEpicOverview } from './open'
import { EditContext, type EditTarget } from './edits-store'
import { GoneEdits } from './GoneEdits'
import { EditableDoc, SaveEdits } from './SectionEditor'
import { fileLinkOf, firstParagraph, plainTitle, specBody, titleOf } from './spec-text'
import { WorkTab } from './WorkTab'
import { TicketsTab } from './TicketsTab'
import './epic-overview.css'

type Overview = EpicRead['overview']
type OverviewTicket = Overview['tickets'][number]
type TabId = 'overview' | 'spec' | 'tickets' | 'materials' | 'work'

const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'spec', label: 'Spec' },
  { id: 'tickets', label: 'Tickets' },
  { id: 'materials', label: 'Materials' },
  { id: 'work', label: 'Work' },
]


const STATE_WORDS: Readonly<Record<OverviewTicket['state'], string>> = { done: 'done', work: 'in work', blocked: 'blocked', open: 'open', none: 'no status' }

/** The words of each kind of material, one and many, in the order the Materials tab groups them. */
const KIND_WORDS: Readonly<Record<EpicMaterial['kind'], readonly [string, string]>> = {
  draft: ['draft', 'drafts'],
  critic: ['critic review', 'critic reviews'],
  adr: ['ADR', 'ADRs'],
  note: ['note', 'notes'],
  prototype: ['prototype', 'prototypes'],
  image: ['image', 'images'],
  pdf: ['PDF', 'PDFs'],
  'epic-file': ['file of the Epic folder', 'files of the Epic folder'],
}

const nn = (num: number): string => String(num).padStart(2, '0')
const counted = (count: number, [one, many]: readonly [string, string]): string => `${count} ${count === 1 ? one : many}`

// ── the header ──────────────────────────────────────────────────────────────

function ProgressBar({ done, total }: { done: number; total: number }) {
  return (
    <span className="w-eo__bar" role="img" aria-label={`${done} of ${total} Tickets done`}>
      <span className="w-eo__bar-done" style={{ width: `${total === 0 ? 0 : Math.round((done / total) * 100)}%` }} />
    </span>
  )
}

function Header({ overview, edits, onBack, headingRef }: { overview: Overview; edits: EpicRead['edits']; onBack: () => void; headingRef?: Ref<HTMLHeadingElement> | undefined }) {
  const { header } = overview
  const accepted = header.acceptedLine ?? (overview.spec === null ? 'No spec.md' : 'Spec not accepted yet')
  // The title follows the same source as the model's `sourceLine`: a main branch that did not resolve is the Project folder.
  const sourceTitle =
    header.source.mode === 'silent'
      ? 'Read from the Workflow folder on disk (Silent mode): no GitHub call, no model'
      : header.source.sha === null
        ? 'Read from the Project folder on disk: the main branch did not resolve; no GitHub call, no model'
        : 'Read from one commit of the main branch (ADR-0107): no GitHub call, no model'
  return (
    <header className="w-eo__header" data-testid="epic-overview-header">
      <div className="w-eo__top">
        <BackButton onBack={onBack} />
        <span className="w-eo__tag">
          <KindIcon kind="epic" size={12} />
          Epic
        </span>
        <span className="w-eo__name w-mono">{header.name}</span>
        <span className="w-eo__source" data-testid="epic-overview-source" title={sourceTitle}>
          {header.sourceLine}
        </span>
        <SaveEdits edits={edits} />
      </div>
      <h1 className="w-eo__title" tabIndex={-1} ref={headingRef}>
        {header.title ?? header.name}
      </h1>
      <div className="w-eo__meta">
        <span className="w-eo__stage w-mono" data-testid="epic-overview-stage" title="The stage of the Epic, by the rule of epic-status">
          {header.stage ?? 'no stage'}
        </span>
        {header.progress.total > 0 ? <ProgressBar done={header.progress.done} total={header.progress.total} /> : null}
        <span data-testid="epic-overview-progress">{header.progress.total > 0 ? `${header.progressText} done` : 'No Tickets yet'}</span>
        <span className="w-eo__sep" aria-hidden="true" />
        <span data-testid="epic-overview-accepted">{accepted}</span>
      </div>
    </header>
  )
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="w-eo__back" onClick={onBack} title="Back to where the overview was opened from (Esc)">
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 3.5L5.5 8l4.5 4.5" />
      </svg>
      Back
      <kbd className="w-eo__kbd" aria-hidden="true">
        esc
      </kbd>
    </button>
  )
}

// ── the Overview tab ────────────────────────────────────────────────────────

function OverviewTab({ projectId, read, onTab }: { projectId: string; read: EpicRead; onTab: (tab: TabId) => void }) {
  const { overview } = read
  const byNum = new Map(overview.tickets.map((ticket) => [ticket.num, ticket]))
  const next = overview.overview.next === null ? undefined : byNum.get(overview.overview.next)
  const latest = overview.overview.latestResults.map((num) => byNum.get(num)).filter((ticket): ticket is OverviewTicket => ticket?.result != null)
  return (
    <div className="w-eo__overview">
      <div className="w-eo__main">
        <section className="w-eo__section" aria-labelledby="w-eo-waves">
          <h2 id="w-eo-waves" className="w-eo__h">
            Progress by wave
          </h2>
          {overview.tickets.length === 0 ? (
            <p className="w-eo__muted">No Tickets yet.</p>
          ) : (
            <>
              {overview.waves.from === 'blocked-by' ? <p className="w-eo__muted">The spec has no Waves table: the waves follow the order of Blocked by.</p> : null}
              <ul className="w-eo__waves">
                {overview.waves.list.map((wave) => {
                  const name = wave.wave === null ? 'Outside the plan' : `Wave ${wave.wave}`
                  return (
                    <li key={wave.wave ?? 'none'} className="w-eo__wave" data-testid="epic-overview-wave" aria-label={`${name}: ${wave.done} of ${wave.total} done`}>
                      <span className="w-eo__wave-name">{name}</span>
                      <span className="w-eo__wave-tickets">
                        {wave.tickets.map((num) => {
                          const ticket = byNum.get(num)
                          return (
                            <span key={num} className="w-eo__ticket w-mono" data-state={ticket?.state} title={ticket === undefined ? nn(num) : `${nn(num)} ${titleOf(ticket)} · ${STATE_WORDS[ticket.state]}`}>
                              {nn(num)}
                            </span>
                          )
                        })}
                      </span>
                      <span className="w-eo__wave-count w-mono" aria-hidden="true">
                        {wave.done}/{wave.total}
                      </span>
                    </li>
                  )
                })}
              </ul>
              <p className="w-eo__next" data-testid="epic-overview-next">
                {next === undefined ? (
                  'No Ticket is ready to start.'
                ) : (
                  <>
                    Next: <span className="w-mono">{nn(next.num)}</span> {titleOf(next)}
                  </>
                )}
              </p>
            </>
          )}
        </section>
        <section className="w-eo__section" aria-labelledby="w-eo-results">
          <h2 id="w-eo-results" className="w-eo__h">
            Latest results
          </h2>
          {latest.length === 0 ? (
            <p className="w-eo__muted">No Ticket has a result yet.</p>
          ) : (
            latest.map((ticket) => (
              <article key={ticket.num} className="w-eo__result" data-testid="epic-overview-result" aria-labelledby={`w-eo-result-${ticket.num}`}>
                <h3 id={`w-eo-result-${ticket.num}`} className="w-eo__result-title">
                  <span className="w-mono w-eo__muted">{nn(ticket.num)}</span> {titleOf(ticket)}
                </h3>
                <p className="w-eo__result-meta">
                  {ticket.result!.at === null ? 'done' : `done ${localDate(ticket.result!.at)}`}
                  {' · '}
                  {ticket.prs.length === 0 ? 'no PR' : ticket.prs.map((pr) => `${pr.repo === null ? '' : pr.repo}#${pr.number}`).join(', ')}
                </p>
                <Markdown text={firstParagraph(ticket.result!.text)} projectId={projectId} fileLink={fileLinkOf(read.materials, overview.header.name, `issues/${nn(ticket.num)}-${ticket.slug}.md`)} />
              </article>
            ))
          )}
        </section>
      </div>
      <aside className="w-eo__side" aria-label="Summaries">
        <SpecSummary read={read} onTab={onTab} />
        <MaterialsSummary materials={read.materials} onTab={onTab} />
        <WorkSummary overview={overview} onTab={onTab} />
      </aside>
    </div>
  )
}

function TabLink({ label, tab, onTab }: { label: string; tab: TabId; onTab: (tab: TabId) => void }) {
  return (
    <button type="button" className="w-link w-eo__tab-link" onClick={() => onTab(tab)}>
      {label}
      <span aria-hidden="true"> →</span>
    </button>
  )
}

function SpecSummary({ read, onTab }: { read: EpicRead; onTab: (tab: TabId) => void }) {
  const { spec, header } = read.overview
  return (
    <section className="w-eo__section" aria-labelledby="w-eo-sum-spec" data-testid="epic-overview-spec-summary">
      <h2 id="w-eo-sum-spec" className="w-eo__h">
        Spec
      </h2>
      {spec === null || read.spec === null ? (
        <p className="w-eo__muted">No spec.md</p>
      ) : (
        <>
          <dl className="w-eo__kv">
            <dt>Accepted</dt>
            <dd>{header.acceptedAt ?? 'not yet'}</dd>
            <dt>Size</dt>
            <dd>
              {read.spec.split(/\r?\n/u).length} lines · {spec.sections.length} {spec.sections.length === 1 ? 'section' : 'sections'}
            </dd>
          </dl>
          <TabLink label="Read the spec" tab="spec" onTab={onTab} />
        </>
      )}
    </section>
  )
}

function MaterialsSummary({ materials, onTab }: { materials: readonly EpicMaterial[]; onTab: (tab: TabId) => void }) {
  const found = materials.filter((each) => each.found)
  const missing = materials.length - found.length
  const kinds = (Object.keys(KIND_WORDS) as EpicMaterial['kind'][]).map((kind) => [kind, found.filter((each) => each.kind === kind).length] as const).filter(([, count]) => count > 0)
  return (
    <section className="w-eo__section" aria-labelledby="w-eo-sum-materials" data-testid="epic-overview-materials-summary">
      <h2 id="w-eo-sum-materials" className="w-eo__h">
        Materials
      </h2>
      {materials.length === 0 ? (
        <p className="w-eo__muted">No materials</p>
      ) : (
        <>
          <ul className="w-eo__list">
            {kinds.map(([kind, count]) => (
              <li key={kind}>{counted(count, KIND_WORDS[kind])}</li>
            ))}
            {missing > 0 ? <li className="w-eo__muted">{missing} not found</li> : null}
          </ul>
          <TabLink label="All materials" tab="materials" onTab={onTab} />
        </>
      )}
    </section>
  )
}

function WorkSummary({ overview, onTab }: { overview: Overview; onTab: (tab: TabId) => void }) {
  const prs = overview.tickets.reduce((sum, ticket) => sum + ticket.prs.length, 0)
  const results = overview.tickets.filter((ticket) => ticket.result !== null).length
  return (
    <section className="w-eo__section" aria-labelledby="w-eo-sum-work" data-testid="epic-overview-work-summary">
      <h2 id="w-eo-sum-work" className="w-eo__h">
        Work
      </h2>
      <dl className="w-eo__kv">
        <dt>Pull requests</dt>
        <dd>{prs === 0 ? 'none yet' : prs}</dd>
        <dt>Results</dt>
        <dd>{results === 0 ? 'none yet' : results}</dd>
      </dl>
      <TabLink label="All work" tab="work" onTab={onTab} />
    </section>
  )
}

// ── the Spec tab ────────────────────────────────────────────────────────────

function SpecTab({ projectId, read }: { projectId: string; read: EpicRead }) {
  const spec = read.overview.spec
  const prefix = useId()
  const text = useRef<HTMLDivElement>(null)
  const body = spec === null || read.spec === null ? '' : specBody(read.spec, spec)
  const sections = spec?.sections ?? []
  const idOf = (at: number) => `${prefix}-section-${at}`
  // The same function while the materials stay: the markdown of the spec is not parsed again on each render.
  const fileLink = useMemo(() => fileLinkOf(read.materials, read.overview.header.name, 'spec.md'), [read.materials, read.overview.header.name])
  // The spec as the editor needs it (ticket 12): its text with the version to edit on; null when it cannot be edited.
  const file = useMemo(() => (read.specFile === null || read.spec === null ? null : { ...read.specFile, text: read.spec }), [read.specFile, read.spec])

  // The headings of the drawn text get the ids the table of contents links to, by their words, else by their order.
  // The text is drawn by section (ticket 12), so the H2 of every part of it count.
  useEffect(() => {
    const holders = text.current?.querySelectorAll('.w-md')
    if (holders === undefined || holders.length === 0) return
    const headings = [...holders].flatMap((holder) => [...holder.children].filter((child): child is HTMLElement => child.tagName === 'H2'))
    const used = new Set<HTMLElement>()
    // By order only while every section's heading is drawn: one in the editor (ticket 12) would shift the rest.
    const byOrder = headings.length === sections.length
    sections.forEach((section, at) => {
      const words = plainTitle(section.title)
      const heading = headings.find((each) => !used.has(each) && each.textContent?.trim() === words) ?? (byOrder ? headings.find((each, index) => index >= at && !used.has(each)) : undefined)
      if (heading === undefined) return
      used.add(heading)
      heading.id = idOf(at)
      heading.tabIndex = -1
    })
  })

  if (spec === null || read.spec === null) return <p className="w-eo__muted w-eo__pad">This Epic has no spec.md.</p>

  const go = (event: MouseEvent, at: number) => {
    event.preventDefault()
    const heading = document.getElementById(idOf(at))
    if (heading === null) return
    heading.scrollIntoView?.({ block: 'start' })
    heading.focus({ preventScroll: true })
  }
  return (
    <div className="w-eo__spec">
      <nav className="w-eo__toc" aria-label="Sections of the spec">
        <p className="w-eo__h" aria-hidden="true">
          Sections
        </p>
        {sections.length === 0 ? (
          <p className="w-eo__muted">The spec has no ## sections.</p>
        ) : (
          <ol className="w-eo__toc-list">
            {sections.map((section, at) => (
              <li key={`${section.line}`}>
                <a className="w-eo__toc-link" href={`#${idOf(at)}`} onClick={(event) => go(event, at)}>
                  {plainTitle(section.title)}
                </a>
              </li>
            ))}
          </ol>
        )}
      </nav>
      <div className="w-eo__spec-body">
        {spec.fields.length > 0 ? (
          <table className="w-eo__fields" aria-label="Spec header">
            <tbody>
              {spec.fields.map((field) => (
                <tr key={field.line}>
                  <th scope="row">{field.key}</th>
                  <td>
                    <Markdown text={field.value} projectId={projectId} fileLink={fileLink} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <div ref={text} data-testid="epic-overview-spec-text">
          {file === null ? (
            <Markdown text={body} projectId={projectId} fileLink={fileLink} />
          ) : (
            <EditableDoc file={file} shown={(whole) => specBody(whole, spec)} render={(part) => <Markdown text={part} projectId={projectId} fileLink={fileLink} />} />
          )}
        </div>
      </div>
    </div>
  )
}

// ── the view ────────────────────────────────────────────────────────────────

export interface EpicOverviewViewProps {
  projectId: string
  read: EpicRead
  /** «Back» and Esc: where the overview was opened from. */
  onBack: () => void
  /** The heading of the view: the focus goes there when the view opens. */
  headingRef?: Ref<HTMLHeadingElement> | undefined
  /** The Ticket to show open: the view starts on the Tickets tab with it open (ticket 13). */
  openTicket?: number | null | undefined
  /** An edit, an Undo or a Save happened (ticket 12): read the Epic again. */
  onEdited?: (() => void) | undefined
  /** Why the last read failed: `read` is the one before it. */
  staleReason?: string | undefined
}

/** The overview of one Epic as read; it starts on the Overview tab, or on the Tickets tab with `openTicket` open. */
export function EpicOverviewView({ projectId, read, onBack, headingRef, openTicket = null, onEdited, staleReason }: EpicOverviewViewProps) {
  const [tab, setTab] = useState<TabId>(openTicket === null ? 'overview' : 'tickets')
  const edited = useRef(onEdited)
  useEffect(() => {
    edited.current = onEdited
  })
  const epic = read.overview.header.name
  const mode = read.overview.header.source.mode
  // One value per Epic and mode: the memo'd Ticket rows are not drawn again for a new read.
  const target = useMemo<EditTarget>(() => ({ projectId, epic, mode, onEdited: () => edited.current?.() }), [projectId, epic, mode])
  return (
    <EditContext.Provider value={target}>
    <div className="w-eo" data-testid="epic-overview" data-epic={read.overview.header.name}>
      <Header overview={read.overview} edits={read.edits} onBack={onBack} headingRef={headingRef} />
      {staleReason === undefined ? null : (
        <p className="w-eo__stale w-eo__error" role="alert" data-testid="epic-overview-stale">
          The overview of {epic} could not be read again: {staleReason}. It is shown as last read.
        </p>
      )}
      <GoneEdits edits={read.edits} />
      <Tabs value={tab} onValueChange={setTab} className="w-eo__tabs">
        <TabList className="w-eo__tablist" aria-label="Epic overview">
          {TABS.map((each) => (
            <Tab key={each.id} value={each.id} className="w-eo__tab">
              {each.label}
            </Tab>
          ))}
        </TabList>
        <TabPanel value="overview" className="w-eo__panel">
          <OverviewTab projectId={projectId} read={read} onTab={setTab} />
        </TabPanel>
        <TabPanel value="spec" className="w-eo__panel">
          <SpecTab projectId={projectId} read={read} />
        </TabPanel>
        <TabPanel value="tickets" className="w-eo__panel" data-testid="epic-overview-tickets-panel">
          <TicketsTab projectId={projectId} read={read} openTicket={openTicket} />
        </TabPanel>
        <TabPanel value="materials" className="w-eo__panel">
          <MaterialsTab projectId={projectId} read={read} />
        </TabPanel>
        <TabPanel value="work" className="w-eo__panel">
          <WorkTab projectId={projectId} read={read} />
        </TabPanel>
      </Tabs>
    </div>
    </EditContext.Provider>
  )
}

/**
 * What `epic.read` answered for one opening: the Epic, or why it could not be read; neither while it reads. Both when a
 * read failed after one that worked: the Epic as read before stays on the screen (worfy-polish ticket 541).
 */
interface ReadState {
  key: string
  read?: EpicRead
  error?: string
}

/**
 * Reads the Epic while the view shows it, and again on each `epic.changed` of it: main watches its files (and in Full
 * mode the main branch) from `epic.watch` until `epic.unwatch`, which goes when the view is left.
 */
function useEpicRead(projectId: string | null, epic: string | null, active: boolean, opened: number): { state: ReadState | null; again: () => void; retry: () => void } {
  const key = `${opened}\0${projectId}\0${epic}`
  const [state, setState] = useState<ReadState | null>(null)
  // Reads the open Epic again: after an edit, an Undo or a Save (ticket 12), which no watch of the Epic folder sees in Full mode.
  const again = useRef<() => void>(() => {})
  useEffect(() => {
    if (!active || projectId === null || epic === null) return
    let live = true
    let asked = 0
    const read = () => {
      const ask = ++asked
      void invoke('epic.read', { projectId, epic }).then((result) => {
        if (!live || ask !== asked) return
        if (result.ok) setState({ key, read: result.value })
        else setState((before) => ({ key, ...(before?.key === key && before.read !== undefined ? { read: before.read } : {}), error: failureReason('epic.read', result.error) }))
      })
    }
    const unsubscribe = subscribe('epic.changed', (payload) => {
      if (payload.projectId === projectId && payload.epic === epic) read()
    })
    again.current = read
    read()
    void invoke('epic.watch', { projectId, epic }).then((result) => {
      if (!result.ok) console.error('epic.watch failed, the overview is not read again on a change:', result.error)
    })
    return () => {
      live = false
      again.current = () => {}
      unsubscribe()
      void invoke('epic.unwatch', { projectId, epic }).then((result) => {
        if (!result.ok) console.error('epic.unwatch failed:', result.error)
      })
    }
  }, [active, projectId, epic, key])
  const readAgain = useCallback(() => again.current(), [])
  /** Of a read that failed: the screen shows again that it reads. */
  const retry = useCallback(() => {
    setState(null)
    again.current()
  }, [])
  return { state: state !== null && state.key === key ? state : null, again: readAgain, retry }
}

/** The outlines of the overview: its text on the left, its lists on the right. */
function OverviewLoading({ epic }: { epic: string }) {
  return (
    <Skeleton what={epic} testId="epic-overview-reading">
      <div className="w-eo__overview">
        <div>
          {[38, 92, 86, 90, 54, 30, 88, 71].map((width) => (
            <SkeletonLine key={width} width={width} />
          ))}
        </div>
        <div>
          {[52, 84, 76, 80, 62].map((width) => (
            <SkeletonLine key={width} width={width} />
          ))}
        </div>
      </div>
    </Skeleton>
  )
}

/** The view in the shell's main area (AppShell.tsx): openEpicOverview (open.ts) opens it, Esc and «Back» leave it. */
export function EpicOverviewScreen({ activeProjectId }: { activeProjectId?: string | undefined }) {
  const active = useNavigation((state) => state.view === 'epic-overview')
  const projectId = useEpicOverview((state) => state.projectId)
  const epic = useEpicOverview((state) => state.epic)
  const opened = useEpicOverview((state) => state.opened)
  const ticket = useEpicOverview((state) => state.ticket ?? null)
  const { state: read, again, retry } = useEpicRead(projectId, epic, active, opened)
  const heading = useRef<HTMLHeadingElement>(null)
  const focused = useRef(0)
  const lastProject = useRef(activeProjectId)
  const leave = () => leaveReturnable('epic-overview')

  // Another Project picked in the sidebar: the Epic on screen is not its own.
  useEffect(() => {
    const before = lastProject.current
    lastProject.current = activeProjectId
    if (before === activeProjectId) return
    if (useNavigation.getState().view === 'epic-overview' && useEpicOverview.getState().projectId !== activeProjectId) setView('canvas')
  }, [activeProjectId])

  // The focus on the heading at each opening, once the Epic is read: Esc and Tab work from there at once.
  const shown = read?.read !== undefined
  useEffect(() => {
    if (!active || !shown || opened === focused.current) return
    focused.current = opened
    heading.current?.focus()
  }, [active, shown, opened])

  // Esc goes back where the overview was opened from, unless something else takes it: an open layer — a dialog, a
  // menu, a Select's list (theme/open-layers.ts) — or a text field. As the Story view does.
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target instanceof Element ? event.target : null
      if (layerOf(target) !== null || target?.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return
      if (openLayers().length > 0) return
      leaveReturnable('epic-overview')
    }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [active])

  if (projectId === null || epic === null) {
    return (
      <div className="w-eo-holder">
        <p className="w-eo__muted w-eo__pad">No Epic overview is open. An overview opens from an Epic frame, the sidebar, the Project panel or the Command palette.</p>
      </div>
    )
  }
  return (
    <div className="w-eo-holder">
      {read?.read !== undefined ? (
        <EpicOverviewView key={opened} projectId={projectId} read={read.read} onBack={leave} headingRef={heading} openTicket={ticket} onEdited={again} staleReason={read.error} />
      ) : (
        <div className="w-eo">
          <div className="w-eo__header">
            <div className="w-eo__top">
              <BackButton onBack={leave} />
              <span className="w-eo__name w-mono">{epic}</span>
            </div>
          </div>
          {read?.error !== undefined ? (
            <div className="w-eo__pad">
              <LoadFailed text={`The overview of ${epic} could not be read`} reason={read.error} onRetry={retry} />
            </div>
          ) : (
            <OverviewLoading epic={epic} />
          )}
        </div>
      )}
    </div>
  )
}

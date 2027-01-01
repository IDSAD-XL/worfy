// The place of a check of a Sitting (worfy-guided-acceptance ticket 03): what worfy opens for the person to look at — a section of a
// document, the other checks of the Epic, or pictures. It says when it is shown, which lets the answers be given, and when
// it cannot be: a section or a picture that is not there is a fault of the Check recipe (`onBroken`), and the Sitting goes
// on; a read main refused is not, so it is said with Retry.
import { useEffect, useEffectEvent, useState } from 'react'
import { isEpicLine } from '../../shared/acceptance/epic-line'
import { whyNotChecked } from '../../shared/acceptance/queue'
import { countOf, documentOf, itemRows, openOthers, openOthersText, reasonText, rowCheckKey, rowOf, sameCheck, sameItem, yesOf, type SeenItem } from '../../shared/acceptance/sitting'
import type { AcceptanceItemRow, AcceptanceReady, SittingCheck, SittingState } from '../../shared/ipc/acceptance'
import { failureReason } from '../../shared/ipc/channels'
import { sectionText } from '../../shared/workflow/section-edit'
import type { EvidenceItem, Ticket, WorkflowModel } from '../../shared/workflow/types'
import { ShownFile, type EvidenceFile } from '../canvas/nodes/EvidencePreview'
import { linkFolderOf } from '../canvas/nodes/ticket-text'
import { invoke } from '../ipc'
import { Markdown } from '../markdown/Markdown'
import { currentPlatform } from '../platform'
import { ImageOverlay } from '../session/MessageAttachments'
import { LoadFailed, Skeleton, SkeletonBlock, SkeletonPicture } from '../theme/kit/Skeleton'
import { useWorkflow } from '../workflow/useWorkflow'
import { CheckWindow } from './CheckWindow'
import { plainText } from './item-text'
import { useAcceptance } from './useAcceptance'

type TextRecipe = Extract<AcceptanceReady, { place: 'text' }>
type PicturesRecipe = Extract<AcceptanceReady, { place: 'pictures' }>
type Section = Exclude<TextRecipe['open'], { from: 'epic' }>

export interface PlaceProps {
  check: SittingCheck
  /** The check as the queue has it now. */
  row: AcceptanceItemRow
  recipe: AcceptanceReady
  /** The root of the check's Project; undefined while the list of Projects is not read. */
  root: string | undefined
  sitting: SittingState
  /** The place stands on the screen; `commit`: of what is shown, null for a build that names none. */
  onShown: (commit: string | null) => void
  /** The place is not there: the step of the recipe, and why. */
  onBroken: (step: string, error: string) => void
}

export function CheckPlace(props: PlaceProps) {
  const { recipe } = props
  if (recipe.place === 'app') return <CheckWindow check={props.check} onShown={props.onShown} />
  if (recipe.place === 'pictures') return <Pictures {...props} recipe={recipe} />
  return recipe.open.from === 'epic' ? <WholeEpic {...props} recipe={recipe} /> : <Document {...props} recipe={recipe} open={recipe.open} />
}

/** The outlines of a document on its way. */
export function DocumentOutlines() {
  return (
    <Skeleton what="the text of the check" className="w-sitting-doc">
      <div className="w-sitting-doc__page w-sitting-doc__outlines">
        <SkeletonBlock style={{ width: '46%', height: 20 }} />
        <SkeletonBlock style={{ width: '100%', height: 46 }} />
        <SkeletonBlock style={{ width: '92%', height: 46 }} />
        <SkeletonBlock style={{ width: '64%', height: 18 }} />
      </div>
    </Skeleton>
  )
}

interface Read {
  text: string
  baseDir: string | undefined
  /** The text has an edit nobody has merged. */
  edited: boolean
}
type Reading = { read: Read } | { step: string; error: string } | { refused: string }

/** The section `open` names, as main reads the document now. */
async function readSection(projectId: string, epic: string, open: Section): Promise<Reading> {
  const cut = (text: string, baseDir: string | undefined, edited = false): Reading => {
    const section = sectionText(text, open.section)
    return section === null ? { step: 'open.section', error: `${documentOf(open)} has no section "${open.section}", or more than one` } : { read: { text: section, baseDir, edited } }
  }
  if (open.from === 'adr') {
    const list = await invoke('docs.adrs', { projectId })
    if (!list.ok) return { refused: failureReason('docs.adrs', list.error) }
    const adr = list.value.adrs.find(({ number }) => Number(number) === open.adr)
    if (adr === undefined) return { step: 'open.adr', error: `there is no ${documentOf(open)}` }
    const text = await invoke('docs.read', { projectId, path: adr.path })
    return text.ok ? cut(text.value.text, linkFolderOf({ path: undefined, relative: text.value.path })) : { refused: failureReason('docs.read', text.error) }
  }
  const whole = await invoke('epic.read', { projectId, epic })
  if (!whole.ok) return { refused: failureReason('epic.read', whole.error) }
  const { spec, specFile, overview } = whole.value
  if (open.from === 'spec') return spec === null ? { step: 'open.from', error: 'the Epic has no spec.md' } : cut(spec, linkFolderOf({ path: specFile?.path, relative: undefined }), (specFile?.pending ?? null) !== null)
  const ticket = overview.tickets.find(({ num }) => num === open.ticket)
  if (ticket === undefined) return { step: 'open.ticket', error: `the Epic has no ${documentOf(open)}` }
  const file = await invoke('tickets.read', { projectId, epic, num: ticket.num, slug: ticket.slug })
  return file.ok ? cut(file.value.text, linkFolderOf({ path: file.value.path, relative: file.value.relative })) : { refused: failureReason('tickets.read', file.error) }
}

function Document({ row, recipe, open, onShown, onBroken }: PlaceProps & { recipe: TextRecipe; open: Section }) {
  const { projectId, epic } = row.ticket
  const commit = recipe.commit ?? recipe.writtenFor
  const [read, setRead] = useState<Read | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const take = useEffectEvent((reading: Reading, of: string) => {
    if ('read' in reading) {
      setRead(reading.read)
      setRefused(null)
      onShown(of)
      return
    }
    // What the person reads stays: the next commit of main took nothing from it they were asked about.
    if (read !== null) return
    if ('refused' in reading) setRefused(reading.refused)
    else onBroken(reading.step, reading.error)
  })
  // The queue sends a new object for the same place.
  const place = JSON.stringify(open)
  useEffect(() => {
    let live = true
    void readSection(projectId, epic, JSON.parse(place) as Section).then((reading) => {
      if (live) take(reading, commit)
    })
    return () => {
      live = false
    }
  }, [projectId, epic, place, commit, attempt])
  if (refused !== null) {
    const again = (): void => {
      setRefused(null)
      setAttempt((count) => count + 1)
    }
    return <LoadFailed text={`${documentOf(open)} could not be read`} reason={refused} onRetry={again} />
  }
  if (read === null) return <DocumentOutlines />
  return (
    <div className="w-sitting-doc" data-testid="sitting-document">
      <div className="w-sitting-doc__page">
        <p className="w-acc-muted">
          {documentOf(open)}
          {read.edited ? ' · with an edit that is not in main yet' : null}
        </p>
        <Markdown text={read.text} projectId={projectId} baseDir={read.baseDir} />
      </div>
    </div>
  )
}

// ── the Epic as a whole ──

interface Other {
  key: string
  ref: string
  text: string
  /** What it waits for; null once it is accepted. */
  why: string | null
  /** It keeps the Epic from a Yes: with a Yes given or sent it does not. */
  open: boolean
}

/** What a check of the Epic waits for. */
function whyWaits(item: EvidenceItem, ticket: Ticket, tickets: readonly Ticket[], row: AcceptanceItemRow | undefined, of: SeenItem, sitting: SittingState): string {
  const given = [...sitting.checks, ...sitting.held].find((each) => sameItem(each, of) && (each.answer === 'yes' || each.answer === 'wrong'))
  if (given !== undefined) return given.answer === 'yes' ? 'You said Yes: it goes before this one' : 'You said that something is wrong'
  if (row?.sent?.state === 'sent') return 'Sent: waits for its line in the Ticket'
  if (item.state === 'failed') return `Failed: ${item.evidence.findLast(({ verdict }) => verdict === 'fail')?.ref ?? 'no words'}`
  const notYet = whyNotChecked(ticket, tickets)
  if (notYet !== null) return notYet
  if (row?.recipe?.state === 'cannot') return reasonText(row.recipe.reason, item.needs?.platform, currentPlatform())
  return row?.recipe?.state === 'broken' ? 'Could not be prepared' : 'Waits for you'
}

/** The other checks of the Epic that are the owner's own, by Ticket and item; `open`: the rows that keep the Epic from a Yes (openOthers). */
function othersOf(check: AcceptanceItemRow, model: Pick<WorkflowModel, 'tickets'>, rows: readonly AcceptanceItemRow[], open: readonly AcceptanceItemRow[], sitting: SittingState): Other[] {
  const { projectId, epic } = check.ticket
  const tickets = model.tickets.filter((ticket) => ticket.epic === epic).sort((a, b) => a.num - b.num)
  return tickets.flatMap((ticket) =>
    (ticket.evidence ?? []).flatMap((item) => {
      const of: SeenItem = { projectId, epic, num: ticket.num, item: item.index, text: item.text }
      if (!item.manual || isEpicLine(item.text) || sameCheck(of, rowCheckKey(check))) return []
      const accepted = item.checked || item.state === 'verified'
      const ref = `${String(ticket.num).padStart(2, '0')} · ${item.index}`
      const row = rowOf(rows, of)
      return [{ key: ref, ref, text: plainText(item), why: accepted ? null : whyWaits(item, ticket, model.tickets, row, of, sitting), open: row !== undefined && open.includes(row) }]
    }),
  )
}

function WholeEpic(props: PlaceProps & { recipe: TextRecipe }) {
  const [attempt, setAttempt] = useState(0)
  // A new key asks main for the Tickets again.
  return <EpicList key={attempt} {...props} onRetry={() => setAttempt((count) => count + 1)} />
}

function EpicList({ row, recipe, root, sitting, onShown, onRetry }: PlaceProps & { recipe: TextRecipe; onRetry: () => void }) {
  const { model, error, unconfirmed } = useWorkflow(root)
  const { state } = useAcceptance()
  const failure = error ?? model?.error?.message
  const ready = model !== undefined && failure === undefined && unconfirmed !== true
  const commit = recipe.commit ?? recipe.writtenFor
  const shown = useEffectEvent(() => onShown(commit))
  useEffect(() => {
    if (ready) shown()
  }, [ready, commit])
  if (failure !== undefined) return <LoadFailed text="The checks of the Epic could not be read" reason={failure} onRetry={onRetry} />
  if (!ready) return <DocumentOutlines />
  const rows = itemRows(state)
  // The same count as the reason of an inactive Yes: both say what keeps the Epic open.
  const open = openOthers(rows, row, yesOf(sitting))
  const others = othersOf(row, model, rows, open, sitting)
  const none = others.length === 0 ? 'This Epic has no other check of yours' : others.every(({ why }) => why === null) ? 'Every other check of this Epic is accepted' : 'Every other check of this Epic has your Yes'
  return (
    <div className="w-sitting-doc" data-testid="sitting-epic">
      <div className="w-sitting-doc__page">
        <h3 className="w-sitting-doc__title">{open.length > 0 ? openOthersText(open.length) : none}</h3>
        <ul className="w-sitting-epic">
          {others.map(({ key, ref, text, why, open: keeps }) => (
            <li key={key} data-testid="sitting-epic-item" data-open={keeps}>
              <span className="w-sitting-epic__ref">{ref}</span>
              <span>{text}</span>
              <span className={why === null ? 'w-sitting-answer' : 'w-sitting-epic__why'}>{why ?? 'Accepted'}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

// ── pictures ──

const THEMES = { light: 'Light', dark: 'Dark' } as const
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

function Pictures({ row, recipe, onShown, onBroken }: PlaceProps & { recipe: PicturesRecipe }) {
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(new Set())
  const all = recipe.pictures.every(({ file }) => loaded.has(file))
  const shown = useEffectEvent(() => onShown(recipe.writtenFor))
  useEffect(() => {
    if (all) shown()
  }, [all])
  return (
    <div className="w-sitting-pictures" data-count={recipe.pictures.length} data-testid="sitting-pictures">
      <div className="w-sitting-pictures__grid">
        {recipe.pictures.map(({ file, theme }, at) => (
          <ShownFile key={file} projectId={row.ticket.projectId} evidencePath={file} commit={recipe.commit}>
            {(shownFile) => (
              <Picture
                file={shownFile}
                name={nameOf(file)}
                caption={THEMES[theme]}
                here={loaded.has(file)}
                onLoad={() => setLoaded((before) => new Set([...before, file]))}
                onFailed={(why) => onBroken(`open.files[${at}]`, `${nameOf(file)}: ${why}`)}
              />
            )}
          </ShownFile>
        ))}
      </div>
      <p className="w-acc-muted">
        {countOf(recipe.pictures.length, 'picture')} of commit <span className="w-mono">{recipe.writtenFor.slice(0, 7)}</span>
      </p>
    </div>
  )
}

function Picture({ file, name, caption, here, onLoad, onFailed }: { file: EvidenceFile | null; name: string; caption: string; here: boolean; onLoad: () => void; onFailed: (why: string) => void }) {
  const [open, setOpen] = useState(false)
  const failure = file === null ? 'File not found' : file.failure
  const failed = useEffectEvent(onFailed)
  useEffect(() => {
    if (failure !== null) failed(failure)
  }, [failure])
  return (
    <figure className="w-sitting-picture" data-testid="sitting-picture">
      {file === null || failure !== null ? (
        <p className="w-acc-error">{`${name}: ${failure ?? ''}`}</p>
      ) : (
        <button type="button" className="w-sitting-picture__open" aria-label={`Open ${name}`} title={name} onClick={() => setOpen(true)}>
          <img src={file.src} alt={name} onLoad={onLoad} onError={file.failed} />
          {here ? null : <SkeletonPicture />}
        </button>
      )}
      <figcaption>{caption}</figcaption>
      {open && file !== null ? <ImageOverlay src={file.src} name={name} onClose={() => setOpen(false)} /> : null}
    </figure>
  )
}

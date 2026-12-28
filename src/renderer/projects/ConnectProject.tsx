// "Add project" for a folder the Harness does not know yet (worfy-harness ticket 24): one dialog in
// steps over the folder the user picked. The mode — Silent by default, Full not offered for a folder
// above several repositories — and the Workflow folder of Silent mode; then the Harness check and the
// draft Session (`projects.connect.draft`) with its last action and Stop; then the form over the
// draft, checked by the Harness on every edit (`projects.connect.check`), and "Connect", which has
// bin/project-connect write the Profile (`projects.connect.write`). Nothing is written before
// "Connect"; the folder was read in step 1 (ProjectsSection.tsx, `projects.connect.inspect`). The
// form starts with the GitHub account (GithubAccount.tsx, worfy-harness ticket 25), which sets
// `github.account` and `workflow.finish` of the draft.
//
// On a Linked machine (worfy-link ticket 11) every step runs there (`machine`, through invokeOn):
// its folder, its Harness, its draft Session, its Profile; the Workflow folder is chosen with
// FolderBrowser over its folders, and the first-run screen and the gh sign-in of this Machine are
// not offered for it.
//
// The draft and the write may take longer than the link waits for an answer (worfy-polish ticket 435): they go on there,
// so the dialog asks for the end of the same one (`followed`) and shows it as running. When the connection itself breaks
// off, the dialog says so, and "Try again" or "Connect" first asks how the one before ended. The form can be edited
// meanwhile (worfy-polish ticket 501): what that write left out is said, and its problems are not put on another form.
//
// The window may load again under the dialog (worfy-polish ticket 467): `onProgress` tells where it stands
// (connect-progress.ts), and with `saved` it goes on from there: the same draft and the same write, asked for at once.
//
// The look follows the first-run screen (docs/design/F-SPEC.md, "First run"): a dialog over the
// window on a backdrop of black at 25%, header, scrolling body, footer with the shared action
// buttons; colours only from the token roles.
//
// A modal window of the kit (theme/kit/Dialog.tsx, worfy-ui-kit ticket 05): its focus trap, its Esc
// and its backdrop. A press on the backdrop closes it only on the first step, Esc on every step but
// while Connect writes. FolderBrowser is drawn inside it and over it. Once an answer or a field of the
// draft is changed (worfy-polish ticket 400), the backdrop does not close it, and Esc and Cancel ask in
// the footer first (useDiscardQuestion.ts); so do "Choose another folder…" and "First-run checks…", and all of them
// over a draft nobody changed, in words about the draft (ticket 402).
import { useEffect, useEffectEvent, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import '../canvas/actions/actions.css'
import './connect-project.css'
import { failureReason, type InvokeOutput, type IpcResult } from '../../shared/ipc/channels'
import { LINK_NO_ANSWER, LINK_UNREACHABLE, NOT_KNOWN_THERE } from '../../shared/ipc/linked'
import { PROFILE_COMMANDS } from '../../shared/ipc/profile-edit'
import { withGithubAccount, type ConnectFolder, type ConnectMode, type DraftIssue, type GithubChoice, type ProfileDraft, type ProjectsState, type ProjectView, type WorkflowFinish } from '../../shared/ipc/projects'
import { TEMP_FOLDER_LABEL, TEMP_FOLDER_WARNING } from '../../shared/temp-folder'
import type { VendorId } from '../../shared/vendors/vendor'
import { followed, invoke, invokeOn, subscribe, subscribeOn } from '../ipc'
import { Chip, type ChipVariant } from '../theme/Chip'
import { Dialog } from '../theme/kit/Dialog'
import { RadioGroup, RadioOption } from '../theme/kit/RadioGroup'
import { StatusChip } from '../theme/primitives'
import type { ConnectProgress, ConnectStep } from './connect-progress'
import { DiscardQuestion } from './DiscardQuestion'
import { FolderBrowser } from './FolderBrowser'
import { GithubAccount } from './GithubAccount'
import { fieldStyles, getAt, isJson, issuesAt, list, setAt, text, words } from './profile-fields'
import { Field, ListField, SelectField, TextField } from './ProfileFields'
import { useDiscardQuestion } from './useDiscardQuestion'

export interface ConnectedProject {
  project: ProjectView
  notice: string | null
  state: ProjectsState
}

export interface ConnectProjectProps {
  folder: ConnectFolder
  /**
   * The Machine of the folder, where every step runs: null — this Machine, a Linked machine's id —
   * that one. Left out: the window's Machine, as `invoke` routes.
   */
  machine?: string | null
  /** The name of a Linked machine, shown in the dialog. */
  machineName?: string
  /** Where the Harness keeps its state: the default Workflow folder is under it. */
  harnessHome: string
  onClose: () => void
  onConnected: (connected: ConnectedProject) => void
  /** "Choose another folder…": the picker again. */
  onPickAnother: () => void
  /** The Harness stops the connection: the first-run screen sets it up. */
  onFirstRun: () => void
  /** The Vendor accounts the account step of "Add project" chose (worfy-accounts ticket 05); sent with Connect. */
  vendorAccounts?: Partial<Record<VendorId, string>>
  /** Where the dialog stood when the window loaded again: it goes on from there. Read once, as the dialog opens. */
  saved?: ConnectProgress
  /** Where the dialog stands, each time that changes. */
  onProgress?: (progress: ConnectProgress) => void
}

const styles = {
  dialog: {
    width: 640,
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: 'calc(100vh - 48px)',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    borderRadius: 'var(--radius-popover)',
    border: '1px solid var(--border)',
    background: 'var(--surface)',
    color: 'var(--text)',
    boxShadow: 'var(--shadow-node)',
    fontSize: 'var(--text-13)',
    outline: 'none',
  },
  header: { padding: 'var(--space-4) var(--space-4) var(--space-3)', borderBottom: '1px solid var(--border)' },
  title: { margin: '0 0 var(--space-1)', fontSize: 'var(--text-20)', fontWeight: 600 },
  steps: { display: 'flex', gap: 'var(--space-3)', margin: 0, padding: 0, listStyle: 'none', fontSize: 'var(--text-12)', color: 'var(--text-muted)' },
  stepCurrent: { color: 'var(--text)', fontWeight: 600 },
  body: { overflowY: 'auto', padding: 'var(--space-3) var(--space-4)', flex: 1 },
  section: { margin: '0 0 var(--space-4)' },
  sectionTitle: { margin: '0 0 var(--space-2)', color: 'var(--text-muted)', fontSize: 'var(--text-11)', fontWeight: 600 },
  mono: { fontFamily: 'var(--font-mono)', fontSize: 'var(--text-12)', fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' },
  secondary: { color: 'var(--text-secondary)', fontSize: 'var(--text-12)' },
  folderLine: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' },
  repos: { margin: 'var(--space-1) 0 0', padding: 0, listStyle: 'none' },
  modes: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-2)' },
  // Both cards of a row are as tall as the taller one.
  modeCard: { display: 'flex' },
  modeName: { fontWeight: 600 },
  field: fieldStyles.field,
  grid: fieldStyles.grid,
  label: fieldStyles.label,
  input: fieldStyles.input,
  textarea: {
    minHeight: 140,
    padding: 'var(--space-2)',
    borderRadius: 'var(--radius-button)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--border-strong)',
    background: 'var(--bg)',
    color: 'var(--text)',
    fontFamily: 'var(--font-mono)',
    fontSize: 'var(--text-12)',
    resize: 'vertical',
  },
  readOnly: fieldStyles.readOnly,
  fieldError: fieldStyles.fieldError,
  invalid: fieldStyles.invalid,
  issues: { margin: '0 0 var(--space-3)', padding: 'var(--space-2) var(--space-3)', border: '1px solid var(--border)', borderRadius: 'var(--radius-button)', background: 'var(--surface-raised)', listStyle: 'none' },
  json: { margin: 'var(--space-2) 0 0', padding: 'var(--space-2)', maxHeight: 220, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-button)', background: 'var(--surface-raised)', fontFamily: 'var(--font-mono)', fontSize: 'var(--text-11)', whiteSpace: 'pre-wrap' },
  status: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', margin: '0 0 var(--space-2)' },
  footer: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', padding: 'var(--space-3) var(--space-4)', borderTop: '1px solid var(--border)' },
  footerMessage: { flex: 1, minWidth: 0, fontSize: 'var(--text-12)', color: 'var(--text-secondary)', overflowWrap: 'anywhere' },
  footerError: { flex: 1, minWidth: 0, fontSize: 'var(--text-12)', color: 'var(--blocked-text)', overflowWrap: 'anywhere' },
} satisfies Record<string, CSSProperties>

const STEPS = ['Folder', 'Mode', 'Harness', 'Draft', 'Review'] as const

const COMMANDS = PROFILE_COMMANDS

/** The fields of the form, by their draft path; every other path is shown in the list above the form. */
function formPaths(draft: ProfileDraft): string[] {
  return [
    'profile.name',
    ...COMMANDS.map((command) => `profile.commands.${command}`),
    ...draft.gate.flatMap((_entry, index) => [`gate[${index}].root.fast`, `gate[${index}].root.full`, `gate[${index}].key`, `gate[${index}].match`, `gate[${index}].profile`]),
    'profile.tickets.branch',
    'profile.review.lenses',
    'profile.mcp.allowed',
    'profile.language.team',
    'profile.language.docs',
    'profile.attribution',
    'profile.workflow.finish',
    'rules',
  ]
}

const accountOf = (draft: ProfileDraft): string => text(getAt(draft, ['profile', 'github', 'account']))

/** The two fields the account step fills, as one text. */
const githubSays = (draft: ProfileDraft): string => JSON.stringify([accountOf(draft), text(getAt(draft, ['profile', 'workflow', 'finish']))])

/** What the fields of the form say: a field left out and one emptied again say the same. */
function fieldsSay(draft: ProfileDraft): string {
  const fields = formPaths(draft).filter((path) => !path.startsWith('gate['))
  const values = [...fields.map((path) => getAt(draft, path.split('.'))), ...draft.gate.flatMap((entry) => [getAt(entry, ['root', 'fast']), getAt(entry, ['root', 'full'])])]
  return JSON.stringify([accountOf(draft), ...values.map((value) => (Array.isArray(value) ? list(value, ', ') : text(value).replace(/\r\n?/g, '\n')))])
}

/** The draft that runs at `step`, or may still run on a Machine whose connection was lost. */
const draftOf = (step: ConnectStep): string | undefined => (step.kind === 'drafting' ? step.draftId : step.kind === 'failed' ? step.lost : undefined)

/** The step the dialog opens at: the first one, or the one the window loaded again at, where a draft that may still run is asked for. */
const goingOn = (step: ConnectStep = { kind: 'mode' }): ConnectStep => {
  const draftId = draftOf(step)
  return draftId === undefined ? step : { kind: 'drafting', draftId, activity: 'Asking for the draft…', stopping: step.kind === 'drafting' && step.stopping }
}

/** The write was given the form that is shown. */
const UNCHANGED = { form: false, person: false }

type WriteAnswer = IpcResult<InvokeOutput<'projects.connect.write'>>

type ChipTone = 'working' | 'blocked' | 'neutral'

/** The chips of the steps: Running… working, Failed blocked inside its ring, the repository kind neutral with a border and no icon. */
const CONNECT_CHIP: Record<ChipTone, { variant: ChipVariant; bordered?: true; icon?: null }> = {
  working: { variant: 'working' },
  blocked: { variant: 'blocked', bordered: true },
  neutral: { variant: 'neutral', bordered: true, icon: null },
}

/** How long an edit waits for the next one before the Harness checks the draft. */
export const CHECK_DELAY_MS = 350

export function ConnectProject({ folder, machine, machineName, harnessHome, onClose, onConnected, onPickAnother, onFirstRun, vendorAccounts, saved, onProgress }: ConnectProjectProps) {
  const multi = folder.kind === 'multi-repo'
  /** The folder is on a Linked machine. */
  const remote = typeof machine === 'string'
  const otherName = machineName ?? 'the Linked machine'
  // Every step on the folder's Machine.
  const call: typeof invoke = machine === undefined ? invoke : (channel, ...args) => invokeOn(machine, channel, ...args)
  /** The Workflow folder is being chosen among the Linked machine's folders. */
  const [browsing, setBrowsing] = useState(false)
  const [step, setStep] = useState<ConnectStep>(() => goingOn(saved?.step))
  const [mode, setMode] = useState<ConnectMode>(saved?.mode ?? 'silent')
  const [workflowFolder, setWorkflowFolder] = useState<string | null>(saved?.workflowFolder ?? null)
  const [draft, setDraft] = useState<ProfileDraft | null>(saved?.draft ?? null)
  /** The draft before the person's edits: as the Session wrote it, with the account the account step chose by itself. */
  const [drafted, setDrafted] = useState<ProfileDraft | null>(saved?.drafted ?? null)
  const [issues, setIssues] = useState<DraftIssue[]>([])
  const [checking, setChecking] = useState(false)
  /** Why the last check could not run: Connect waits for a check that ran. */
  const [checkError, setCheckError] = useState<string | null>(null)
  /** The write under way, or the one whose end the connection lost: Connect asks for that before it writes again. */
  const [writeId, setWriteId] = useState<string | null>(saved?.writeId ?? null)
  const [writing, setWriting] = useState(writeId !== null)
  /** The connection lost the end of the write: "Connect" asks for it, whatever the form says by now. */
  const endUnknown = writeId !== null && !writing
  /** The form that write was given, and the same with what the account step has chosen by itself since. */
  const [sent, setSent] = useState(saved?.sent ?? null)
  /** The form has changed while no check of it could run: it is checked once the end of the write is known. */
  const [unchecked, setUnchecked] = useState(false)
  /** The GitHub accounts are being read (from the form's start): Connect waits for the account they choose. */
  const [readingAccounts, setReadingAccounts] = useState(true)
  /** The account the person picked, and the finish they chose with the account it was for: a read of the accounts keeps both. */
  const [picked, setPicked] = useState(saved?.picked)
  const [ownFinish, setOwnFinish] = useState<GithubChoice | null>(saved?.ownFinish ?? null)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
  const titleId = useId()
  const drafting = step.kind === 'drafting' ? step.draftId : null
  // Whether the dialog is still on screen: a draft the link lost is followed only while it is. A write is to its end: the
  // Project it adds is opened all the same (worfy-polish ticket 402).
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const tellProgress = useEffectEvent(() => onProgress?.({ step, mode, workflowFolder, draft, drafted, picked, ownFinish, writeId, sent }))
  useEffect(() => {
    tellProgress()
  }, [step, mode, workflowFolder, draft, drafted, picked, ownFinish, writeId, sent])
  // The edit the last check was asked for: an older answer that arrives later is dropped.
  const checkSeq = useRef(0)

  // The last action of the draft Session, while it runs.
  useEffect(() => {
    if (drafting === null) return
    const follow = ({ draftId, text }: { draftId: string; text: string }): void => {
      setStep((current) => (current.kind === 'drafting' && current.draftId === draftId ? { ...current, activity: text } : current))
    }
    return machine === undefined ? subscribe('projects.connect.activity', follow) : subscribeOn(machine, 'projects.connect.activity', follow)
  }, [drafting, machine])

  const name = draft ? text(draft.profile.name) : ''
  const defaultFolder = multi ? folder.root : `${harnessHome}/projects/${name || '<name>'}/workflow/`
  const shownFolder = mode === 'full' ? null : (workflowFolder ?? defaultFolder)

  const stop = (): void => {
    if (step.kind !== 'drafting') return
    setStep({ ...step, stopping: true })
    void call('projects.connect.stop', { draftId: step.draftId })
  }

  /** The draft that runs, or may still run on a Machine whose connection was lost. */
  const stopDraft = (): void => {
    const draftId = draftOf(step)
    if (draftId !== undefined) void call('projects.connect.stop', { draftId })
  }
  const stopAndClose = (): void => {
    stopDraft()
    onClose()
  }
  const answered = mode !== 'silent' || workflowFolder !== null
  const draftEdited = draft !== null && drafted !== null && fieldsSay(draft) !== fieldsSay(drafted)
  /** What closing would lose: the draft a Session wrote is its work, also when nobody changed it. */
  const unsaved = draftEdited ? 'edits' : draft !== null ? 'draft' : answered ? 'edits' : undefined
  const { asking, close: closeOrAsk, leave, discard, keep, answerByEdit, cancelButton } = useDiscardQuestion({ edited: unsaved !== undefined, onClose: stopAndClose })
  const close = (): void => {
    if (!writing) closeOrAsk()
  }
  const toFirstRun = (): void => {
    if (!writing) leave(onFirstRun)
  }

  /** Writes a draft; with `lost` the end of that one first, and a new one only when it is not known there any more. */
  const startDraft = async (lost?: string): Promise<void> => {
    setMessage(null)
    const draftId = lost ?? crypto.randomUUID()
    setStep({ kind: 'drafting', draftId, activity: lost === undefined ? 'Checking the Harness…' : 'Asking for the draft…', stopping: false })
    if (lost !== undefined) return draftEnds(draftId, followDraft(draftId), () => startDraft())
    const lostThere = `worfy was started again on ${otherName} while the draft was written: it is lost.`
    await draftEnds(draftId, call('projects.connect.draft', { draftId, root: folder.root, mode, workflowFolder }), () => setStep({ kind: 'failed', reason: lostThere, issues: [] }))
  }

  const followDraft = (draftId: string) => call('projects.connect.draft', { draftId, follow: true })

  /** Shows the end of the draft `draftId`, whose answer is `asked`; `unknown`: it is not known there any more. */
  const draftEnds = async (draftId: string, asked: ReturnType<typeof followDraft>, unknown: () => void | Promise<void>): Promise<void> => {
    const result = await followed(asked, () => followDraft(draftId), () => live.current)
    if (!live.current) return
    if (!result.ok) {
      const machineLost = LINK_UNREACHABLE.exec(result.error)?.[1]
      if (machineLost !== undefined) {
        setStep({ kind: 'failed', reason: `The connection to ${machineLost} was lost, and the draft may still be written there. "Try again" asks for the same draft.`, issues: [], lost: draftId })
      } else if (LINK_NO_ANSWER.test(result.error) || NOT_KNOWN_THERE.test(result.error)) {
        // Nobody can get this draft any more.
        void call('projects.connect.stop', { draftId })
        setStep({ kind: 'failed', reason: `The draft takes longer than the link waits, and ${otherName} runs an older worfy that cannot hand it over later. Update worfy there, then try again.`, issues: [] })
      } else setStep({ kind: 'failed', reason: failureReason('projects.connect.draft', result.error), issues: [] })
      return
    }
    const answer = result.value
    switch (answer.status) {
      case 'draft':
        setDraft(answer.draft)
        setDrafted(answer.draft)
        setIssues(answer.issues)
        setStep({ kind: 'form' })
        return
      case 'harness':
        setStep({ kind: 'harness', reason: answer.reason })
        return
      case 'refused':
        setStep({ kind: 'failed', reason: answer.reason, issues: [] })
        return
      case 'stopped':
        setStep({ kind: 'mode' })
        setMessage({ error: false, text: 'Stopped: no draft was written.' })
        return
      case 'failed':
        setStep({ kind: 'failed', reason: answer.reason, issues: answer.issues })
        return
      case 'unknown':
        await unknown()
    }
  }

  const check = async (next: ProfileDraft): Promise<void> => {
    if (writeId !== null) {
      // The write may have gone through: the Harness would call the name and the keys taken, by the person's own Project.
      setUnchecked(true)
      return
    }
    const seq = ++checkSeq.current
    setChecking(true)
    await new Promise((resolve) => setTimeout(resolve, CHECK_DELAY_MS))
    if (seq !== checkSeq.current) return
    const result = await call('projects.connect.check', { draft: next })
    if (seq !== checkSeq.current) return
    setChecking(false)
    if (result.ok) {
      setIssues(result.value.issues)
      setCheckError(null)
    } else setCheckError(failureReason('projects.connect.check', result.error))
  }

  const checkShown = useEffectEvent((): void => {
    setUnchecked(false)
    if (draft !== null) void check(draft)
  })
  useEffect(() => {
    if (writeId === null && unchecked) queueMicrotask(() => checkShown())
  }, [writeId, unchecked])

  const edit = (path: readonly string[], value: unknown): void => {
    if (draft === null) return
    const profile = setAt(draft.profile, path.slice(1), value)
    let gate = draft.gate
    if (path.join('.') === 'profile.name') {
      // Every gate entry names the profile; the entry of one repository is called after it too.
      const previous = text(draft.profile.name)
      gate = gate.map((entry) => ({ ...entry, profile: value, ...(gate.length === 1 && entry.key === previous ? { key: value } : {}) }))
    }
    if (path.join('.') === 'profile.workflow.finish') setOwnFinish({ account: accountOf(draft) || null, finish: value as WorkflowFinish })
    const next = path[0] === 'rules' ? { ...draft, rules: String(value) } : { ...draft, profile, gate }
    setDraft(next)
    answerByEdit()
    // An edit makes the last write's failure stale: what the footer says next is this draft's check.
    setMessage(null)
    void check(next)
  }

  const chooseAccount = (choice: GithubChoice): void => {
    if (draft === null) return
    let own = choice
    // While the accounts are read the choice is the step's own, no edit, unless the person picked an account before.
    if (!readingAccounts) {
      answerByEdit()
      setPicked(choice.account)
      setOwnFinish(null)
      setMessage(null)
    } else {
      if (drafted !== null && accountOf(draft) === accountOf(drafted)) setDrafted(withGithubAccount(drafted, choice))
      if (ownFinish !== null && ownFinish.account === choice.account) own = ownFinish
      if (sent !== null && githubSays(draft) === githubSays(sent.shown)) setSent({ ...sent, shown: withGithubAccount(sent.shown, own) })
    }
    const next = withGithubAccount(draft, own)
    setDraft(next)
    void check(next)
  }

  /** "Check again" takes back what the footer said, as an edit does; the first read of the accounts does not. */
  const readAccounts = (busy: boolean): void => {
    if (busy) setMessage(null)
    setReadingAccounts(busy)
  }

  const editGate = (index: number, key: 'fast' | 'full', input: string): void => {
    if (draft === null) return
    const gate = draft.gate.map((entry, at) => (at === index ? { ...entry, root: { ...(isJson(entry.root) ? entry.root : {}), [key]: words(input, /\s+/) } } : entry))
    const next = { ...draft, gate }
    setDraft(next)
    answerByEdit()
    setMessage(null)
    void check(next)
  }

  const followWrite = (id: string) => call('projects.connect.write', { writeId: id, follow: true })
  /**
   * How the write `id` asked for before ended; null when nothing was written. When worfy there does not know it any more,
   * its Harness tells: a folder it knows is put into the list, as step 1 of "Add project" does, and nothing is written twice.
   */
  const endOfWrite = async (id: string): Promise<WriteAnswer | null> => {
    const result = await followed(followWrite(id), () => followWrite(id), () => true)
    if (!result.ok || result.value.status !== 'unknown') return result
    const inspected = await call('projects.connect.inspect', { path: folder.root, ...(vendorAccounts === undefined ? {} : { vendorAccounts }) })
    if (!inspected.ok) return LINK_UNREACHABLE.test(inspected.error) ? inspected : result
    return inspected.value.status === 'new' ? null : { ok: true, value: inspected.value }
  }

  /**
   * How the form differs from the one the write whose end the connection lost was given: `form` — it says something
   * else, `person` — by an edit, not only by what the account step chose since.
   */
  const changedSince = (): { form: boolean; person: boolean } => {
    if (draft === null || sent === null) return UNCHANGED
    const form = fieldsSay(draft) !== fieldsSay(sent.given)
    return { form, person: form && fieldsSay(draft) !== fieldsSay(sent.shown) }
  }

  const connect = async (): Promise<void> => {
    if (draft === null || writing || checking || readingAccounts || checkError !== null || issues.length > 0) return
    setWriting(true)
    setMessage(null)
    const write = (id: string) => {
      setWriteId(id)
      setSent({ given: draft, shown: draft })
      return followed(call('projects.connect.write', { root: folder.root, draft, writeId: id, ...(vendorAccounts === undefined ? {} : { vendorAccounts }) }), () => followWrite(id), () => true)
    }
    let id = writeId ?? crypto.randomUUID()
    let result = await (writeId === null ? write(id) : endOfWrite(id))
    // The end of the write before is of the form it was given; a write from here on has this one.
    let changed = writeId === null ? UNCHANGED : changedSince()
    if (result === null) {
      id = crypto.randomUUID()
      changed = UNCHANGED
      result = await write(id)
    }
    writeEnded(id, result, changed)
  }

  /**
   * What the dialog says and does at the end of the write `id`. `changed`: how the form shown differs from the one it was
   * given; `loaded`: it was under way as the window loaded again.
   */
  const writeEnded = (id: string, result: WriteAnswer, changed: { form: boolean; person: boolean }, loaded = false): void => {
    setWriting(false)
    // The connection was lost: the footer says so (endUnknown) until "Connect" has asked for the end.
    const lost = !result.ok && LINK_UNREACHABLE.test(result.error)
    setWriteId(lost ? id : null)
    if (lost) return
    if (!result.ok) {
      setMessage({
        error: true,
        text:
          LINK_NO_ANSWER.test(result.error) || NOT_KNOWN_THERE.test(result.error)
            ? `${otherName} runs an older worfy that cannot say later how this ended: the Project may be connected there already. Look for it in the list of its Projects.`
            : failureReason('projects.connect.write', result.error),
      })
      return
    }
    const answer = result.value
    if (answer.status === 'added') {
      setUnchecked(false)
      const { name } = answer.project
      const said = [
        loaded ? `${name} was connected while this window loaded again.` : null,
        changed.person ? `${name} has the form as it was before the connection was lost. Later changes are not in it: make them in "Edit profile…".` : null,
        answer.notice,
      ].filter((line) => line !== null)
      onConnected({ project: answer.project, notice: said.length === 0 ? null : said.join(' '), state: answer.state })
    } else if (answer.status === 'refused' && answer.issues.length > 0 && answer.issues.every((issue) => issue.kind === 'write')) {
      // The write itself failed, the lock of another one included: no field is wrong, and Connect can be pressed again.
      setMessage({ error: true, text: answer.issues.map((issue) => issue.message).join('; ') })
    } else if (answer.status === 'refused' && changed.form) {
      setMessage({ error: false, text: 'The form as it was before the connection was lost was refused there, and nothing was written. "Connect" writes this one.' })
      // Whatever changed it has left it unchecked: it is checked now.
    } else if (answer.status === 'refused') {
      // The script has checked this very form.
      setUnchecked(false)
      setIssues(answer.issues)
    } else if (answer.status === 'unknown') setMessage({ error: true, text: `worfy was started again on ${otherName} meanwhile: whether the Project was connected is not known. Look for it in the list of its Projects.` })
    else setMessage({ error: true, text: answer.reason })
  }

  /** The end of the write `id`, under way as the window loaded again. */
  const askWrite = async (id: string): Promise<void> => {
    const result = await endOfWrite(id)
    if (result === null) {
      setWriting(false)
      setWriteId(null)
      setMessage({ error: true, text: `Nothing was written: ${otherName} does not know that Connect any more, and its Harness does not know the folder.` })
    } else writeEnded(id, result, changedSince(), true)
  }

  /** The window loaded again under the dialog: the end of the draft and of the write that may still go on. */
  const goOn = useEffectEvent((): void => {
    if (saved === undefined) return
    if (saved.writeId !== null) void askWrite(saved.writeId)
    const draftId = draftOf(saved.step)
    if (draftId === undefined) return
    // A Stop the cut may have taken away.
    if (saved.step.kind === 'drafting' && saved.step.stopping) void call('projects.connect.stop', { draftId })
    const reason = `${otherName} does not know this draft any more: worfy was started again there, or never got it. "Try again" writes a new one.`
    void draftEnds(draftId, followDraft(draftId), () => setStep({ kind: 'failed', reason, issues: [] }))
  })
  useEffect(() => {
    queueMicrotask(() => goOn())
  }, [])

  const chooseWorkflowFolder = async (): Promise<void> => {
    // A Linked machine's folders: browsed inside worfy; this Machine's: its system picker.
    if (remote) {
      setBrowsing(true)
      return
    }
    const picked = await invokeOn(null, 'projects.pickFolder', { purpose: 'workflow-folder' })
    if (!picked.ok) setMessage({ error: true, text: picked.error })
    else if (picked.value.path !== null) {
      answerByEdit()
      setWorkflowFolder(picked.value.path)
    }
  }

  const current = step.kind === 'mode' ? 'Mode' : step.kind === 'harness' ? 'Harness' : step.kind === 'form' ? 'Review' : 'Draft'
  const paths = draft ? formPaths(draft) : []
  const general = draft ? issues.filter((issue) => !paths.some((path) => issuesAt([issue], path).length > 0)) : []
  const canConnect = draft !== null && !checking && !writing && !readingAccounts && checkError === null && issues.length === 0

  const folderSection = (
    <section style={styles.section} aria-label="Folder">
      <h3 style={styles.sectionTitle}>Folder</h3>
      <div style={styles.folderLine}>
        <Chip {...CONNECT_CHIP.neutral} label={multi ? `${folder.repos.length} repositories` : 'Git repository'} />
        <span style={styles.mono} data-testid="connect-folder">
          {folder.root}
        </span>
      </div>
      {multi ? (
        <ul style={styles.repos} aria-label="Repositories">
          {folder.repos.map((repo) => (
            <li key={repo.path} style={{ ...styles.mono, color: 'var(--text-secondary)' }}>
              {repo.name}
            </li>
          ))}
        </ul>
      ) : null}
      {folder.refused === undefined ? null : (
        <div data-testid="connect-refused" style={{ ...styles.fieldError, margin: 'var(--space-2) 0 0', overflowWrap: 'anywhere' }}>
          Not connected: git could not read {folder.refused.length === 1 ? 'this repository' : 'these repositories'}.
          <ul style={styles.repos} aria-label="Repositories git could not read">
            {folder.refused.map(({ name: repo, why }) => (
              <li key={repo}>
                <span style={styles.mono}>{repo}</span>: {why}
              </li>
            ))}
          </ul>
        </div>
      )}
      {folder.notice ? <p style={{ ...styles.secondary, margin: 'var(--space-1) 0 0' }}>{folder.notice}</p> : null}
      {folder.insideTemp ? (
        <p role="note" data-testid="connect-temp-warning" style={{ ...styles.secondary, margin: 'var(--space-1) 0 0' }}>
          <StatusChip status="working" label={TEMP_FOLDER_LABEL} /> {TEMP_FOLDER_WARNING}
        </p>
      ) : null}
    </section>
  )

  const chooseMode = (value: ConnectMode): void => {
    answerByEdit()
    setMode(value)
  }

  const modeCard = (value: ConnectMode, title: string, about: string, disabledReason: string | null) => (
    <div style={styles.modeCard} data-testid={`connect-mode-${value}`}>
      <RadioOption card value={value} disabled={disabledReason !== null || step.kind !== 'mode'}>
        <span style={styles.modeName}>{title}</span>
        <br />
        <span style={styles.secondary}>{disabledReason ?? about}</span>
      </RadioOption>
    </div>
  )

  const modeSection = (
    <section style={styles.section} aria-label="Mode">
      <h3 style={styles.sectionTitle}>Mode</h3>
      <RadioGroup aria-label="Mode" style={styles.modes} value={mode} onValueChange={chooseMode}>
        {modeCard('silent', 'Silent mode', 'Tickets, specs, ADRs and the state file live in a Workflow folder outside the repository. The repository gets no trace of the workflow.', null)}
        {modeCard(
          'full',
          'Full mode',
          'The workflow files live in the repository and travel in its branches.',
          multi ? 'Not for a project over several repositories: it is always Silent.' : null,
        )}
      </RadioGroup>
      {mode === 'silent' ? (
        <div style={{ ...styles.field, marginTop: 'var(--space-3)' }}>
          <span style={styles.label}>Workflow folder</span>
          <div style={styles.folderLine}>
            <span style={{ ...styles.mono, ...styles.readOnly, flex: 1 }} data-testid="connect-workflow-folder">
              {shownFolder}
            </span>
            {step.kind === 'mode' ? (
              <>
                <button type="button" className="w-action" onClick={() => void chooseWorkflowFolder()}>
                  Choose…
                </button>
                {workflowFolder !== null ? (
                  <button
                    type="button"
                    className="w-action"
                    onClick={() => {
                      answerByEdit()
                      setWorkflowFolder(null)
                    }}
                  >
                    Use default
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
          <span style={styles.secondary}>{workflowFolder === null ? (multi ? 'Default: the folder itself, where its .scratch/ and HANDOFF.md stay.' : 'Default: a new folder with its own git history, in the Harness state.') : 'Taken as it is.'}</span>
        </div>
      ) : null}
    </section>
  )

  let body: ReactNode
  let footer: ReactNode
  const lostMessage = `The connection to ${otherName} was lost: the Project may have been connected there all the same. "Connect" asks how it ended.`
  const shownMessage = message ?? (endUnknown ? { error: true, text: lostMessage } : step.kind === 'form' && checkError !== null && !checking ? { error: true, text: `The draft could not be checked: ${checkError}` } : null)
  const footerText = shownMessage ? (
    <span style={shownMessage.error ? styles.footerError : styles.footerMessage} role={shownMessage.error ? 'alert' : 'status'} data-testid="connect-message">
      {shownMessage.text}
    </span>
  ) : (
    <span style={styles.footerMessage}>{step.kind === 'form' ? (checking ? 'Checking the draft…' : issues.length > 0 ? `${issues.length} ${issues.length === 1 ? 'problem' : 'problems'} to fix` : 'Nothing is written until Connect.') : 'Nothing is written until Connect.'}</span>
  )

  switch (step.kind) {
    case 'mode':
      body = (
        <>
          {folderSection}
          {modeSection}
        </>
      )
      footer = (
        <>
          {footerText}
          <button type="button" className="w-action" onClick={() => leave(onPickAnother)}>
            Choose another folder…
          </button>
          <button ref={cancelButton} type="button" className="w-action" onClick={close}>
            Cancel
          </button>
          <button type="button" className="w-action w-action--primary" onClick={() => void startDraft()}>
            Write draft
          </button>
        </>
      )
      break
    case 'drafting':
      body = (
        <>
          {folderSection}
          <section style={styles.section} aria-label="Draft">
            <h3 style={styles.sectionTitle}>Draft</h3>
            <div style={styles.status}>
              <Chip {...CONNECT_CHIP.working} label={step.stopping ? 'Stopping…' : 'Running…'} />
              <span style={styles.secondary}>Claude reads the project and drafts its Profile. It changes nothing.</span>
            </div>
            <p style={{ ...styles.mono, margin: 0, color: 'var(--text-secondary)' }} data-testid="connect-activity" aria-live="polite">
              {step.activity}
            </p>
          </section>
        </>
      )
      footer = (
        <>
          {footerText}
          {/* No Cancel here: the focus comes back to Stop, and to Back below. */}
          <button ref={cancelButton} type="button" className="w-action" aria-disabled={step.stopping ? 'true' : undefined} onClick={stop}>
            Stop
          </button>
        </>
      )
      break
    case 'harness':
      body = (
        <>
          {folderSection}
          <section style={styles.section} aria-label="Harness">
            <h3 style={styles.sectionTitle}>Harness</h3>
            <div style={styles.status}>
              <Chip {...CONNECT_CHIP.blocked} label="Failed" />
              <span role="alert" data-testid="connect-harness">
                {step.reason}
              </span>
            </div>
            {remote ? <p style={styles.secondary}>The Harness is set up on {otherName} itself, in its first-run checks.</p> : null}
          </section>
        </>
      )
      footer = (
        <>
          {footerText}
          <button ref={cancelButton} type="button" className="w-action" onClick={() => setStep({ kind: 'mode' })}>
            Back
          </button>
          {remote ? null : (
            <button type="button" className="w-action w-action--primary" onClick={toFirstRun}>
              First-run checks…
            </button>
          )}
        </>
      )
      break
    case 'failed':
      body = (
        <>
          {folderSection}
          <section style={styles.section} aria-label="Draft">
            <h3 style={styles.sectionTitle}>Draft</h3>
            <div style={styles.status}>
              <Chip {...CONNECT_CHIP.blocked} label="Failed" />
              <span role="alert" data-testid="connect-failed">
                {step.reason}
              </span>
            </div>
            {step.issues.length > 0 ? (
              <ul style={styles.issues}>
                {step.issues.map((issue, index) => (
                  <li key={index} style={styles.mono}>
                    {issue.path || 'draft'}: {issue.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </>
      )
      footer = (
        <>
          {footerText}
          <button
            ref={cancelButton}
            type="button"
            className="w-action"
            onClick={() => {
              stopDraft()
              setStep({ kind: 'mode' })
            }}
          >
            Back
          </button>
          <button type="button" className="w-action w-action--primary" onClick={() => void startDraft(step.lost)}>
            Try again
          </button>
        </>
      )
      break
    case 'form': {
      const at = (path: string): string[] => path.split('.')
      const input = (path: string, label: string) => <TextField key={path} path={path} label={label} value={getAt(draft, at(path))} issues={issues} disabled={writing} onChange={(value) => edit(at(path), value)} />
      const listInput = (path: string, label: string) => (
        <ListField key={path} path={path} label={label} value={getAt(draft, at(path))} issues={issues} disabled={writing} separator=", " onChange={(value) => edit(at(path), value)} />
      )
      const select = (path: string, label: string, options: readonly string[]) => (
        <SelectField key={path} path={path} label={label} value={getAt(draft, at(path))} issues={issues} disabled={writing} options={options} onChange={(value) => edit(at(path), value)} />
      )
      body = draft ? (
        <>
          {general.length > 0 ? (
            <ul style={styles.issues} role="alert" aria-label="Problems">
              {general.map((issue, index) => (
                <li key={index} style={{ ...styles.mono, color: 'var(--blocked-text)' }} data-testid="connect-issue">
                  {issue.path || 'draft'}: {issue.message}
                </li>
              ))}
            </ul>
          ) : null}
          <GithubAccount root={folder.root} machine={machine} machineName={machineName} disabled={writing} initial={picked} onChoose={chooseAccount} onBusy={readAccounts} onFirstRun={toFirstRun} />
          <section style={styles.section} aria-label="Profile">
            <h3 style={styles.sectionTitle}>Profile</h3>
            <div style={styles.grid}>
              {input('profile.name', 'Name')}
              <div style={styles.field}>
                <span style={styles.label}>Mode</span>
                <span style={{ ...styles.mono, ...styles.readOnly }} data-testid="connect-form-mode">
                  {text(draft.profile.mode)}
                </span>
              </div>
            </div>
            <div style={styles.field}>
              <span style={styles.label}>Workflow folder</span>
              <span style={{ ...styles.mono, ...styles.readOnly }} data-testid="connect-form-folder">
                {mode === 'full' ? 'none: the files live in the repository' : shownFolder}
              </span>
            </div>
          </section>
          <section style={styles.section} aria-label="Commands">
            <h3 style={styles.sectionTitle}>Commands</h3>
            <div style={styles.grid}>{COMMANDS.map((command) => input(`profile.commands.${command}`, command))}</div>
          </section>
          <section style={styles.section} aria-label="Gate">
            <h3 style={styles.sectionTitle}>Gate</h3>
            {draft.gate.map((entry, index) => (
              <div key={index}>
                <p style={{ ...styles.mono, margin: '0 0 var(--space-1)', color: 'var(--text-secondary)' }}>
                  {text(entry.key)} · {text(entry.match)}
                </p>
                {issuesAt(issues, `gate[${index}].match`)
                  .concat(issuesAt(issues, `gate[${index}].key`), issuesAt(issues, `gate[${index}].profile`))
                  .map((issue, at) => (
                    <p key={at} role="alert" style={{ ...styles.fieldError, margin: '0 0 var(--space-1)' }} data-testid="connect-field-error">
                      {issue.message}
                    </p>
                  ))}
                <div style={styles.grid}>
                  {(['fast', 'full'] as const).map((key) => (
                    <Field key={key} label={`Gate ${key}`} path={`gate[${index}].root.${key}`} issues={issues}>
                      {({ id, invalid, describedBy }) => (
                        <input
                          id={id}
                          className="w-connect-input"
                          style={invalid ? { ...styles.input, ...styles.invalid } : styles.input}
                          defaultValue={list(getAt(entry, ['root', key]), ' ')}
                          aria-invalid={invalid ? 'true' : undefined}
                          aria-describedby={describedBy}
                          disabled={writing}
                          onChange={(event) => editGate(index, key, event.target.value)}
                        />
                      )}
                    </Field>
                  ))}
                </div>
              </div>
            ))}
          </section>
          <section style={styles.section} aria-label="Workflow">
            <h3 style={styles.sectionTitle}>Workflow</h3>
            <div style={styles.grid}>
              {input('profile.tickets.branch', 'Ticket branch')}
              {select('profile.workflow.finish', 'Finish', ['pr-green-ci', 'local-green'])}
              {listInput('profile.review.lenses', 'Review lenses')}
              {listInput('profile.mcp.allowed', 'MCP servers')}
            </div>
          </section>
          <section style={styles.section} aria-label="Language">
            <h3 style={styles.sectionTitle}>Language and attribution</h3>
            <div style={{ ...styles.grid, gridTemplateColumns: '1fr 1fr 1fr' }}>
              {select('profile.language.team', 'Team', ['ru', 'en'])}
              {select('profile.language.docs', 'Documents', ['ru', 'en'])}
              {select('profile.attribution', 'Attribution', ['on', 'off'])}
            </div>
          </section>
          <section style={styles.section} aria-label="rules.md">
            <h3 style={styles.sectionTitle}>rules.md</h3>
            <Field label="rules.md" path="rules" issues={issues}>
              {({ id, invalid, describedBy }) => (
                <textarea id={id} className="w-connect-input" style={invalid ? { ...styles.textarea, ...styles.invalid } : styles.textarea} value={draft.rules} aria-invalid={invalid ? 'true' : undefined} aria-describedby={describedBy} disabled={writing} onChange={(event) => edit(['rules'], event.target.value)} />
              )}
            </Field>
          </section>
          <details style={styles.section}>
            <summary style={styles.sectionTitle}>All profile fields (read-only)</summary>
            <pre style={styles.json} data-testid="connect-json">
              {JSON.stringify(draft.profile, null, 2)}
            </pre>
          </details>
        </>
      ) : null
      footer = (
        <>
          {footerText}
          <button ref={cancelButton} type="button" className="w-action" aria-disabled={writing ? 'true' : undefined} onClick={close}>
            Cancel
          </button>
          <button type="button" className="w-action w-action--primary" disabled={!canConnect} aria-disabled={canConnect ? undefined : 'true'} onClick={() => void connect()}>
            {writing ? 'Connecting…' : 'Connect'}
          </button>
        </>
      )
      break
    }
  }

  return (
    <Dialog
      open
      onClose={close}
      labelledBy={titleId}
      className=""
      // On the first step only, as the window always did, and not over a changed answer.
      closeOnBackdrop={step.kind === 'mode' && unsaved === undefined}
      style={styles.dialog}
      data-testid="connect-project"
      data-step={step.kind}
    >
      <div style={styles.header}>
        <h2 id={titleId} style={styles.title}>
          Add project
        </h2>
        {remote ? (
          <p style={{ ...styles.secondary, margin: '0 0 var(--space-2)' }} data-testid="connect-machine">
            On {otherName}: the Project, its Profile and its draft Session are there.
          </p>
        ) : null}
        <ol style={styles.steps} aria-label="Steps">
          {STEPS.map((name, index) => (
            <li key={name} style={name === current ? styles.stepCurrent : undefined} aria-current={name === current ? 'step' : undefined}>
              {index + 1} {name}
            </li>
          ))}
        </ol>
      </div>
      <div style={styles.body}>{body}</div>
      <div style={styles.footer}>{asking ? <DiscardQuestion about={unsaved} onKeep={keep} onDiscard={discard} /> : footer}</div>
      {/* A window of its own, drawn inside this one in the React tree: Esc there closes it alone. */}
      {browsing && typeof machine === 'string' ? (
        <FolderBrowser
          machine={machine}
          machineName={otherName}
          title="Workflow folder"
          hint="Choose the folder for the tickets, specs, ADRs and the state file of the project."
          onCancel={() => setBrowsing(false)}
          onChoose={(path) => {
            setBrowsing(false)
            answerByEdit()
            setWorkflowFolder(path)
          }}
        />
      ) : null}
    </Dialog>
  )
}

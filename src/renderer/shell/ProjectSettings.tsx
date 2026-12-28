import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import {
  ACTION_LABELS,
  ACTIONS,
  ownWordList,
  PLACEHOLDER_DESCRIPTIONS,
  PLACEHOLDERS,
  projectMasking,
  templateError,
  SHIP_TICKET_VENDOR,
  type ActionTemplates,
  type ProjectMasking,
  type TerminalShellSetting,
} from '../../shared/projects/action-templates'
import type { CodeStoriesSettingState } from '../../shared/ipc/code-stories-setting'
import { CATEGORIES, enabledCategories, LEVELS, type MaskingCategory, type MaskingLevel } from '../../shared/masking/categories'
import type { TeamReviewerState } from '../../shared/ipc/projects'
import { UNNAMED_VENDOR, VENDOR_IDS, vendorLabel, type VendorId } from '../../shared/vendors/vendor'
import { invoke, invokeOn, windowMachine } from '../ipc'
import { IntegrationsSection } from '../integrations/IntegrationsSection'
import { EditProfile } from '../projects/EditProfile'
import { ProjectAccountField } from '../projects/ProjectAccount'
import { unappliedAccounts, type ProjectAccounts } from '../projects/add-project'
import { DiscardQuestion } from '../projects/DiscardQuestion'
import { closeReviewOffer } from '../projects/review-offer'
import { useDiscardQuestion } from '../projects/useDiscardQuestion'
import { useReadOnly } from '../projects/useProjects'
import { SettingSwitch } from '../settings/controls'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import { Select } from '../theme/Select'
import { showToast } from '../toast/toasts'

export interface ProjectSettingsProps {
  /** `path`, the repository root, opens "Edit profile"; without it the button is not shown. */
  project: { id: string; name: string; path?: string }
  /**
   * The Machine of the Project (worfy-link ticket 09): null — this Machine, an id — a Linked
   * machine. Left out: the Machine the window shows.
   */
  machine?: string | null
  /** The tab the window opens at; General without it. */
  initialTab?: 'general' | 'integrations'
  onClose: () => void
}

const styles = {
  dialog: {
    width: 480,
    maxWidth: 'calc(100vw - 32px)',
    // The sections may not fit a small window: the dialog scrolls instead of losing its buttons.
    maxHeight: 'calc(100vh - 32px)',
    overflowY: 'auto',
    boxSizing: 'border-box',
    padding: 'var(--space-4)',
    borderRadius: 'var(--radius-popover)',
    border: '1px solid var(--border)',
    background: 'var(--surface)',
    color: 'var(--text)',
    boxShadow: 'var(--shadow-node)',
    fontSize: 'var(--text-13)',
  },
  title: { margin: '0 0 var(--space-1)', fontSize: 'var(--text-15)', fontWeight: 600 },
  subtitle: { margin: '0 0 var(--space-4)', color: 'var(--text-muted)', fontSize: 'var(--text-12)' },
  field: { display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', marginBottom: 'var(--space-3)' },
  label: { fontWeight: 600 },
  // A label with its switch at the row's end, as in Settings; the dialog's bold label and spacing.
  toggle: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)' },
  input: {
    height: 'var(--row-height)',
    padding: '0 var(--space-2)',
    borderRadius: 'var(--radius-button)',
    border: '1px solid var(--border-strong)',
    background: 'var(--bg)',
    color: 'var(--text)',
    fontFamily: 'var(--font-mono)',
    fontSize: 'var(--text-12)',
  },
  error: { color: 'var(--blocked-text)', fontSize: 'var(--text-12)' },
  hint: { color: 'var(--text-muted)', fontSize: 'var(--text-12)' },
  placeholders: { margin: '0 0 var(--space-4)', padding: 0, listStyle: 'none', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px var(--space-3)' },
  actions: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' },
  folders: { margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' },
  folder: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' },
  // A long path wraps anywhere, so its end — the folder's own name — stays in view.
  folderPath: { flex: 1, minWidth: 0, overflowWrap: 'anywhere', fontSize: 'var(--text-12)' },
} satisfies Record<string, CSSProperties>

/** Whether the Project's Machine (ProjectSettingsProps.machine) is a Linked machine. */
const isRemote = (machine: string | null | undefined): boolean => (machine === undefined ? windowMachine() : machine) !== null

/** That Machine in the words of a hint (worfy-polish ticket 491). */
const machineWords = (machine: string | null | undefined): string => (isRemote(machine) ? 'the Linked machine' : 'this machine')

/** The shells of the Machine of the Project, as terminal.shells answers. */
type ShellOptions = { id: TerminalShellSetting; label: string; found: boolean }[]

/** "Default vendor": a Vendor, or none — New session then lists Claude Code first (worfy-multi-vendor ticket 24). */
type VendorChoice = VendorId | 'none'

const VENDOR_OPTIONS: readonly { value: VendorChoice; label: string }[] = [
  { value: 'none', label: `None (${vendorLabel(UNNAMED_VENDOR)})` },
  ...VENDOR_IDS.map((vendor) => ({ value: vendor, label: vendorLabel(vendor) })),
]

/**
 * "Project settings…": the action templates of one Project (ticket 23 sends them). A template with
 * an unknown placeholder shows its error under the field and cannot be saved; main checks the same
 * schema again (projects.settings.set).
 *
 * On a Machine that has shells to choose from — Windows (worfy-windows ticket 10) — it also shows
 * the shell of the Project's Terminals. The choice applies to the next shell that starts: Restart,
 * or a new Terminal Node. Elsewhere there is no such field, and a saved choice is kept as it is.
 *
 * "Default vendor" (worfy-multi-vendor ticket 24): the Vendor "New session" lists first and a Session
 * started without a pick runs on, and the Vendor of the Project's Orchestrator from its next start
 * (ticket 37). "None" clears it, and Claude Code is then the default.
 *
 * "Claude account", "Codex account" (worfy-accounts ticket 05): the Vendor account of each Vendor with two accounts or
 * more on the Project's Machine; see ProjectAccountField. A change goes to main at once, not with Save: an account picked
 * and not changed is an edit, and Save keeps the window open and says what to press (worfy-polish ticket 448).
 *
 * "Team reviewer" (worfy-human-review ticket 09, spec Q6 (a)): the state of the Project's reviewer in
 * its team's voice, with "Build" ("Update" once built, ticket 10) and "Delete"; see TeamReviewerSection.
 *
 * "Product Session may also write here" (worfy-polish ticket 82): the folders outside the Product Session
 * folder where its writes go without a question, one row each with "Remove". «Always allow in <folder>»
 * on a Product Session's question adds them; a removal is sent with Save, and only then, so a Save of
 * the other fields never touches the list.
 *
 * "Read pull requests from GitHub" (worfy-pr-inbox ticket 03, spec decision Q10): the `prInbox` field, on by
 * default. Off, main runs no gh for the Project's PR inbox; it is sent with Save, and only when changed here.
 *
 * "Code stories for PRs" (worfy-code-stories ticket 03): the Profile field `code_stories.pr`, shown and written at
 * once on a click, not with Save; see CodeStoriesSection.
 *
 * "Edit profile…" (worfy-polish ticket 78) opens the fields of the Project's Profile over this window
 * (EditProfile.tsx): they are the Harness's, written by its `bin/profile-set` on their own Save, not with
 * the settings of this window. Edit profile is drawn inside this window and over it: Esc there closes
 * it alone, and the focus comes back to "Edit profile…".
 *
 * Two tabs (worfy-integrations ticket 08, the prototype Card of ticket 02): General — everything above, saved with
 * Save — and Integrations (integrations/IntegrationsSection.tsx), whose changes go to main at once; the window
 * widens for it.
 *
 * A modal window of the kit (theme/kit/Dialog.tsx, worfy-ui-kit ticket 05): its focus trap, its Esc,
 * its backdrop, and the focus back on what opened it. With edits of General not saved (worfy-polish ticket 400), on
 * either tab, a press on the backdrop does not close it, and Esc, Cancel and Close ask first; what goes to main at once
 * is no edit. While a Save runs nothing closes it: a refused one leaves the edits in it.
 */
export function ProjectSettings({ project, machine, initialTab = 'general', onClose }: ProjectSettingsProps) {
  // The calls go to the Project's Machine.
  const call: typeof invoke = machine === undefined ? invoke : (channel, ...args) => invokeOn(machine, channel, ...args)
  const [templates, setTemplates] = useState<ActionTemplates>()
  const [terminalShell, setTerminalShell] = useState<TerminalShellSetting>()
  // The Vendor as saved (undefined: none), and as chosen in the dialog.
  const [savedVendor, setSavedVendor] = useState<VendorId>()
  const [vendor, setVendor] = useState<VendorChoice>('none')
  // The Vendor accounts of the Project (worfy-accounts ticket 05), used and picked; ProjectAccountField changes them in main.
  const [accounts, setAccounts] = useState<ProjectAccounts>({ used: {}, picked: {} })
  // Save was pressed over an account picked and not changed: the line says what applies it, until an account is picked or changed.
  const [accountLeft, setAccountLeft] = useState(false)
  // «Product Session may also write here» as loaded, and as left after the removals in the dialog.
  const [loadedFolders, setLoadedFolders] = useState<readonly string[]>([])
  const [folders, setFolders] = useState<readonly string[]>([])
  // "Read pull requests from GitHub" as loaded, and as switched in the dialog: absent in settings.json reads as on.
  const [loadedInbox, setLoadedInbox] = useState(true)
  const [inbox, setInbox] = useState(true)
  // Masking (worfy-prompt-privacy ticket 05) as loaded — «Secrets» when settings.json has none — and as set in the dialog.
  const [loadedMasking, setLoadedMasking] = useState<ProjectMasking>(projectMasking({}))
  const [masking, setMasking] = useState<ProjectMasking>(projectMasking({}))
  // The own word list: as loaded (undefined until it is, or when it cannot be), and the text of its field, one word a line.
  const [loadedWords, setLoadedWords] = useState<readonly string[]>()
  const [wordsText, setWordsText] = useState('')
  const [wordsFailure, setWordsFailure] = useState<string>()
  // The list was lost with its file: the empty field is not what the Project has until it is saved (worfy-polish ticket 437).
  const [wordsLost, setWordsLost] = useState(false)
  // The list in plain text is read and written only on the Machine of the Project (`local` channels).
  const remote = isRemote(machine)
  // The fields as loaded: "Build" of the team reviewer closes the window only when none was edited since.
  const [loadedFields, setLoadedFields] = useState<string>()
  const [shells, setShells] = useState<ShellOptions>([])
  const [failure, setFailure] = useState<string>()
  const [saving, setSaving] = useState(false)
  // "Edit profile" is open over the window; the line its Save left.
  const [editingProfile, setEditingProfile] = useState(false)
  // As it is when main answers a Save: "Edit profile" may be opened after the press.
  const editingProfileNow = useRef(editingProfile)
  useEffect(() => {
    editingProfileNow.current = editingProfile
  })
  // The same of the accounts: "Change account" may be answered while the Save goes on.
  const accountsNow = useRef(accounts)
  useEffect(() => {
    accountsNow.current = accounts
  })
  const [tab, setTab] = useState(initialTab)
  const [profileSaved, setProfileSaved] = useState<string>()
  // Of the window, not of the section "Team reviewer": Integrations takes the section away while its Session starts.
  const [reviewer, setReviewer] = useState<ReviewerWork>(NO_REVIEWER_WORK)
  const [reviewerState, setReviewerState] = useState<TeamReviewerState>()
  // The window gives the focus back to "Edit profile…" when it closes (theme/kit/Dialog.tsx).
  const closeProfile = (): void => setEditingProfile(false)
  // A Project of a Linked machine that shares it read-only (worfy-link ticket 25): the settings show, Save is off.
  const readOnly = useReadOnly(machine === undefined ? windowMachine() : machine)
  const titleId = useId()
  const fieldId = useId()
  const shellId = useId()
  const vendorId = useId()
  const firstField = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    const id = { id: project.id }
    void (machine === undefined ? invoke('projects.settings.get', id) : invokeOn(machine, 'projects.settings.get', id)).then((result) => {
      if (!active) return
      if (result.ok) {
        setTemplates(result.value.actionTemplates)
        setTerminalShell(result.value.terminalShell)
        setSavedVendor(result.value.defaultVendor)
        setVendor(result.value.defaultVendor ?? 'none')
        setAccounts({ used: result.value.vendorAccounts ?? {}, picked: {} })
        setLoadedFolders(result.value.productWriteFolders ?? [])
        setFolders(result.value.productWriteFolders ?? [])
        setLoadedInbox(result.value.prInbox ?? true)
        setInbox(result.value.prInbox ?? true)
        setLoadedMasking(projectMasking(result.value))
        setMasking(projectMasking(result.value))
        setLoadedFields(fieldsKey(result.value.actionTemplates, result.value.terminalShell, result.value.defaultVendor ?? 'none', result.value.productWriteFolders ?? [], result.value.prInbox ?? true, projectMasking(result.value)))
      } else setFailure(result.error)
    })
    if (!remote)
      void invoke('projects.masking.words.get', id).then((result) => {
        if (!active) return
        if (result.ok) {
          // A word of a list saved before may have a line end in it, and the field has a word on each line.
          const loaded = ownWordList(result.value.words)
          setLoadedWords(loaded)
          setWordsText(loaded.join('\n'))
          setWordsFailure(result.value.lost)
          setWordsLost(result.value.lost !== undefined)
        } else setWordsFailure(result.error)
      })
    // No answer, or a failure, leaves the list empty: the field is not shown.
    void (machine === undefined ? invoke('terminal.shells') : invokeOn(machine, 'terminal.shells')).then((result) => {
      if (active && result.ok) setShells(result.value)
    })
    return () => {
      active = false
    }
  }, [project.id, machine, remote])

  const loaded = templates !== undefined
  const words = ownWordList(wordsText.split('\n'))
  const wordsEdited = loadedWords !== undefined && JSON.stringify(words) !== JSON.stringify(loadedWords)
  const unapplied = unappliedAccounts(accounts)
  const edited = wordsEdited || unapplied.length > 0 || (templates !== undefined && loadedFields !== undefined && fieldsKey(templates, terminalShell, vendor, folders, inbox, masking) !== loadedFields)
  const { asking, close: closeOrAsk, keep, answerByEdit, cancelButton } = useDiscardQuestion({ edited, onClose })
  const close = (): void => {
    if (!saving) closeOrAsk()
  }
  /** A field's setter as the person uses it: an edit answers the question. */
  const byHand =
    <T,>(set: (value: T) => void) =>
    (value: T): void => {
      answerByEdit()
      set(value)
    }

  const changeAccounts = (change: (before: ProjectAccounts) => ProjectAccounts): void => {
    setAccountLeft(false)
    setAccounts(change)
  }

  useEffect(() => {
    if (loaded) firstField.current?.focus()
  }, [loaded])

  const errors = Object.fromEntries(ACTIONS.map((action) => [action, templates ? templateError(templates[action]) : undefined]))
  const invalid = ACTIONS.some((action) => errors[action] !== undefined)

  const save = async (): Promise<void> => {
    if (!templates || invalid || saving || readOnly !== null) return
    // Enter in a field saves also while the question stands.
    answerByEdit()
    setAccountLeft(false)
    setSaving(true)
    // The whole settings go back: the templates, and the shell when one is chosen or was saved before.
    // "Default vendor": a Vendor, or null to clear a saved one; nothing when none was saved or chosen,
    // so a Linked machine on a build from before the field takes the save too.
    const defaultVendor = vendor !== 'none' ? vendor : savedVendor !== undefined ? null : undefined
    // The folders removed here, not the list left: a folder «Always allow» added while the dialog stood open stays.
    const productWriteFoldersRemoved = loadedFolders.filter((folder) => !folders.includes(folder))
    const settings = {
      actionTemplates: templates,
      ...(terminalShell === undefined ? {} : { terminalShell }),
      ...(defaultVendor === undefined ? {} : { defaultVendor }),
      ...(productWriteFoldersRemoved.length === 0 ? {} : { productWriteFoldersRemoved }),
      // Only a change: a save that leaves the switch alone keeps what settings.json says.
      ...(inbox === loadedInbox ? {} : { prInbox: inbox }),
      // Only a change, as the switch above: Masking never chosen stays absent, and reads as «Secrets».
      ...(sameMasking(masking, loadedMasking) ? {} : { masking }),
    }
    const result = await call('projects.settings.set', { id: project.id, settings })
    if (!result.ok) {
      setSaving(false)
      setFailure(result.error)
      return
    }
    // Saved, whatever comes of the word list: what the fields say now is no edit any more, and an earlier refusal is over.
    setFailure(undefined)
    setLoadedFields(fieldsKey(templates, terminalShell, vendor, folders, inbox, masking))
    setSavedVendor(vendor === 'none' ? undefined : vendor)
    setLoadedFolders(folders)
    setLoadedInbox(inbox)
    setLoadedMasking(masking)
    // The own word list goes on its own `local` channel to the Masking store, never with the settings.
    const wordsSaved = wordsEdited || wordsLost ? await invoke('projects.masking.words.set', { id: project.id, words }) : undefined
    setSaving(false)
    if (wordsSaved?.ok === true) {
      setLoadedWords(words)
      setWordsLost(false)
      setWordsFailure(undefined)
    }
    if (wordsSaved !== undefined && !wordsSaved.ok) setFailure(wordsSaved.error)
    // Only "Change account" moves the Project to another account: it may stop its Sessions, and asks first.
    else if (unappliedAccounts(accountsNow.current).length > 0) setAccountLeft(true)
    // "Edit profile" may hold edits of its own, and it would close with this window.
    else if (!editingProfileNow.current) onClose()
  }

  /**
   * "Build" or "Update" of the team reviewer was answered; `refused` — why no Session started. Started, the window closes,
   * so the new Session Node is in sight, unless edits, "Edit profile" with edits of its own, or Integrations would close with it.
   */
  const reviewerBuilt = (refused: string | undefined): void => {
    if (refused === undefined && !edited && !editingProfile && tab === 'general') return onClose()
    setReviewer({ busy: false, started: refused === undefined, failure: refused })
    if (tab === 'general') return
    const key = `team-reviewer:${project.id}`
    if (refused === undefined) showToast({ kind: 'success', key, text: `The team reviewer's Session has started on the Canvas of ${project.name}.` })
    else showToast({ kind: 'error', key, text: `Team reviewer: ${refused}` })
  }
  // The window as it is when main answers: an edit may be made, or "Edit profile" opened, after the press. Closed
  // meanwhile, nobody is told: the window open then is another one.
  const reviewerBuiltNow = useRef(reviewerBuilt)
  useEffect(() => {
    reviewerBuiltNow.current = reviewerBuilt
    return () => {
      reviewerBuiltNow.current = () => undefined
    }
  })

  // The defaults depend on the Harness on the machine (worfy-harness ticket 12): main says which.
  // They are the defaults of the action templates: the shell chosen for the Terminals stays.
  const resetToDefault = async (): Promise<void> => {
    const result = await call('projects.settings.defaults')
    if (result.ok) {
      setFailure(undefined)
      setTemplates(result.value.actionTemplates)
    } else setFailure(result.error)
  }

  return (
    <Dialog open onClose={close} closeOnBackdrop={!edited} labelledBy={titleId} className="" style={tab === 'integrations' ? { ...styles.dialog, width: 820 } : styles.dialog} data-testid="project-settings">
      <h2 id={titleId} style={styles.title}>
        Project settings
      </h2>
      <Tabs value={tab} onValueChange={byHand(setTab)}>
      <TabList className="w-int-tabs" aria-label="Project settings">
        <Tab value="general" className="w-int-tab" data-testid="project-settings-tab-general">
          General
        </Tab>
        <Tab value="integrations" className="w-int-tab" data-testid="project-settings-tab-integrations">
          Integrations
        </Tab>
      </TabList>
      <TabPanel value="integrations">
        <IntegrationsSection project={project} machine={machine} readOnly={readOnly} />
        <div style={{ ...styles.actions, justifyContent: 'flex-end', marginTop: 'var(--space-3)' }}>
          {asking ? (
            <DiscardQuestion onKeep={keep} onDiscard={onClose} Answer={Button} />
          ) : (
            <Button ref={cancelButton} aria-disabled={saving} onClick={close}>
              Close
            </Button>
          )}
        </div>
      </TabPanel>
      <TabPanel value="general">
      <p style={styles.subtitle}>
        {project.name} · the message each action sends. Empty means the action is not configured.
      </p>

      {templates
        ? ACTIONS.map((action, index) => {
            const id = `${fieldId}-${action}`
            const error = errors[action]
            return (
              <div key={action} style={styles.field}>
                <label htmlFor={id} style={styles.label}>
                  {ACTION_LABELS[action]}
                </label>
                <input
                  ref={index === 0 ? firstField : undefined}
                  id={id}
                  type="text"
                  spellCheck={false}
                  autoComplete="off"
                  style={styles.input}
                  value={templates[action]}
                  placeholder="Not configured"
                  aria-invalid={error !== undefined}
                  aria-describedby={error ? `${id}-error` : undefined}
                  onChange={(event) => byHand(setTemplates)({ ...templates, [action]: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) void save()
                  }}
                />
                {error ? (
                  <span id={`${id}-error`} role="alert" style={styles.error}>
                    {error}
                  </span>
                ) : null}
              </div>
            )
          })
        : !failure && <p style={styles.hint}>Loading…</p>}

      {templates && shells.length > 0 ? (
        <div style={styles.field}>
          <label htmlFor={shellId} style={styles.label}>
            Terminal shell
          </label>
          {/* Named by the label above; Esc on its open list closes the list alone, not this window. */}
          <Select<TerminalShellSetting>
            id={shellId}
            style={styles.input}
            value={terminalShell ?? 'powershell'}
            options={shells.map((shell) => ({ value: shell.id, label: shell.found ? shell.label : `${shell.label} — not found on ${machineWords(machine)}` }))}
            onChange={byHand(setTerminalShell)}
            data-testid="project-settings-shell"
          />
          <span style={styles.hint}>Applies to the next shell: Restart a Terminal, or open a new one.</span>
        </div>
      ) : null}

      {templates ? (
        <div style={styles.field}>
          <label htmlFor={vendorId} style={styles.label}>
            Default vendor
          </label>
          {/* Named by the label above; Esc on its open list closes the list alone, not this window. */}
          <Select<VendorChoice> id={vendorId} style={styles.input} value={vendor} options={VENDOR_OPTIONS} onChange={byHand(setVendor)} data-testid="project-settings-vendor" />
          <span style={styles.hint}>
            Listed first in New session. The Orchestrator runs on it from its next start: New Orchestrator Session, or the next start of worfy. Ship ticket runs on {vendorLabel(SHIP_TICKET_VENDOR)}{' '}
            whatever is chosen here.
          </span>
        </div>
      ) : null}

      {templates ? <ProjectAccountField project={project} accounts={accounts} onAccounts={byHand(changeAccounts)} readOnly={readOnly !== null} {...(machine === undefined ? {} : { machine })} /> : null}

      {templates ? (
        <section style={styles.field} aria-label="Product Session may also write here" data-testid="product-write-folders">
          <span style={styles.label}>Product Session may also write here</span>
          {folders.length === 0 ? (
            <span style={styles.hint} data-testid="product-write-folders-empty">
              No folders yet.
            </span>
          ) : (
            <ul style={styles.folders}>
              {folders.map((folder) => (
                <li key={folder} style={styles.folder} data-testid="product-write-folder">
                  <code className="w-mono" style={styles.folderPath} title={folder}>
                    {folder}
                  </code>
                  <Button aria-label={`Remove ${folder}`} disabled={readOnly !== null} onClick={() => byHand(setFolders)(folders.filter((each) => each !== folder))}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <span style={styles.hint}>
            A Product Session writes outside its own folder only after it asks; "Always allow in" a folder adds it here, and it then writes there without asking. A removal applies on Save.
          </span>
        </section>
      ) : null}

      {templates ? (
        <section style={styles.field} aria-label="Pull requests" data-testid="project-settings-pr-inbox">
          <div style={styles.toggle}>
            <span style={styles.label}>Read pull requests from GitHub</span>
            <SettingSwitch label="Read pull requests from GitHub" checked={inbox} onChange={byHand(setInbox)} disabled={readOnly !== null} title={readOnly ?? undefined} testId="project-settings-pr-inbox-switch" />
          </div>
          <span style={styles.hint}>
            The Pull requests view and its sidebar section: the open PRs and review requests of the Project&apos;s repositories, searched every 5 minutes. Off, worfy runs no gh for them.
          </span>
        </section>
      ) : null}

      {templates ? (
        <MaskingSection
          masking={masking}
          onChange={byHand(setMasking)}
          words={remote ? null : { text: wordsText, loaded: loadedWords !== undefined, failure: wordsFailure }}
          onWordsChange={byHand(setWordsText)}
          readOnly={readOnly}
        />
      ) : null}

      {project.path === undefined ? null : <CodeStoriesSection root={project.path} machine={machine} readOnly={readOnly} />}

      {project.path === undefined ? null : (
        <section style={styles.field} aria-label="Profile" data-testid="project-settings-profile">
          <span style={styles.label}>Profile</span>
          <span style={styles.hint}>The Harness&apos;s profile of the Project: commands, ticket paths, review lenses, languages, worktrees.</span>
          <div style={styles.actions}>
            <Button onClick={() => setEditingProfile(true)}>
              Edit profile…
            </Button>
          </div>
          {profileSaved === undefined ? null : (
            <span role="status" style={styles.hint} data-testid="project-settings-profile-saved">
              {profileSaved}
            </span>
          )}
        </section>
      )}

      <TeamReviewerSection projectId={project.id} machine={machine} readOnly={readOnly !== null} edited={edited} state={reviewerState} onState={setReviewerState} work={reviewer} onWork={setReviewer} onBuilt={(refused) => reviewerBuiltNow.current(refused)} />

      <p style={{ ...styles.hint, margin: '0 0 var(--space-1)' }}>Placeholders</p>
      <ul style={styles.placeholders} aria-label="Placeholders">
        {PLACEHOLDERS.map((name) => (
          <li key={name} style={{ display: 'contents' }}>
            <code className="w-mono">{`{${name}}`}</code>
            <span style={styles.hint}>{PLACEHOLDER_DESCRIPTIONS[name]}</span>
          </li>
        ))}
      </ul>

      {readOnly !== null ? (
        <p className="w-read-only-note" style={{ margin: '0 0 var(--space-3)' }} data-testid="project-settings-read-only">
          {readOnly}
        </p>
      ) : null}

      {failure ? (
        <p role="alert" style={{ ...styles.error, margin: '0 0 var(--space-3)' }}>
          {failure}
        </p>
      ) : null}

      {accountLeft ? (
        <p role="alert" style={{ ...styles.error, margin: '0 0 var(--space-3)' }} data-testid="project-settings-account-left">
          The rest is saved. {unapplied.map((each) => `${vendorLabel(each, 'short')} account`).join(' and ')} did not change: press “Change account” next to it, or pick the account in use again.
        </p>
      ) : null}

      <div style={styles.actions}>
        {asking ? (
          <DiscardQuestion onKeep={keep} onDiscard={onClose} Answer={Button} />
        ) : (
          <>
            <Button disabled={!templates} onClick={() => void resetToDefault()}>
              Reset to default
            </Button>
            <span style={{ flex: 1 }} />
            <Button ref={cancelButton} aria-disabled={saving} onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!templates || invalid || saving || readOnly !== null} onClick={() => void save()}>
              Save
            </Button>
          </>
        )}
      </div>
      </TabPanel>
      </Tabs>
      {/* A window of its own, drawn inside this one in the React tree: Esc there closes it alone. */}
      {editingProfile && project.path !== undefined ? (
        <EditProfile
          project={{ name: project.name, path: project.path }}
          machine={machine}
          readOnly={readOnly}
          onClose={closeProfile}
          onSaved={(warning) => {
            closeProfile()
            setProfileSaved(warning === null ? 'Profile saved.' : `Profile saved; ${warning}.`)
          }}
        />
      ) : null}
    </Dialog>
  )
}

/** What the editable fields of the dialog say, as one string, to tell whether any was edited since the load; no shell saved shows PowerShell. */
function fieldsKey(templates: ActionTemplates, terminalShell: TerminalShellSetting | undefined, vendor: VendorChoice, folders: readonly string[], inbox: boolean, masking: ProjectMasking): string {
  return JSON.stringify([ACTIONS.map((action) => templates[action]), terminalShell ?? 'powershell', vendor, folders, inbox, maskingKey(masking)])
}

/** Masking as one string, whatever the order its categories were turned in. */
function maskingKey(masking: ProjectMasking): string {
  const categories = CATEGORIES.flatMap((category) => (masking.categories?.[category] === undefined ? [] : [[category, masking.categories[category]]]))
  return JSON.stringify([masking.level, masking.mode, categories])
}

const sameMasking = (a: ProjectMasking, b: ProjectMasking): boolean => maskingKey(a) === maskingKey(b)

/** The names of the levels on the slider, from Off up (worfy-prompt-privacy spec, owner decision Q4). */
const LEVEL_LABELS: Readonly<Record<MaskingLevel, string>> = {
  off: 'Off',
  secrets: 'Secrets',
  secretsContacts: 'Secrets + contacts',
  allPersonal: 'All personal',
}

const CATEGORY_LABELS: Readonly<Record<MaskingCategory, string>> = {
  secrets: 'Secrets',
  finance: 'Finance',
  contacts: 'Contacts',
  network: 'Network',
  people: 'People',
  identifiers: 'Identifiers',
  ownWords: 'Own words',
}

interface MaskingSectionProps {
  masking: ProjectMasking
  onChange: (masking: ProjectMasking) => void
  /**
   * The own word list's field; null on a Linked machine, where the list in plain text is never sent. `failure`: why the
   * list could not be read (the field is then not shown) or was lost (the field is empty).
   */
  words: { text: string; loaded: boolean; failure: string | undefined } | null
  onWordsChange: (text: string) => void
  /** Why the Project of a Linked machine is shared read-only; null with full access. */
  readOnly: string | null
}

/**
 * "Masking" of Project settings (worfy-prompt-privacy ticket 05, stories 12, 13, 15, 16): the level on one slider, each
 * category on or off over the level, Detect only, and the Project's own word list. Moving the slider drops the
 * categories turned over the previous level: the new level's set is taken whole. A category switched back to what
 * the level says keeps no override. All of it applies on Save; the word list goes to the Masking store, not settings.json.
 */
function MaskingSection({ masking, onChange, words, onWordsChange, readOnly }: MaskingSectionProps) {
  const wordsId = useId()
  const enabled = enabledCategories(masking.level, masking.categories)
  const byLevel = enabledCategories(masking.level)
  const disabled = readOnly !== null

  // A category switched to what the level says keeps no override; no override left, no `categories`.
  const setCategory = (category: MaskingCategory, on: boolean): void => {
    const categories = Object.fromEntries(
      CATEGORIES.flatMap((each) => {
        const value = each === category ? (on === byLevel.has(category) ? undefined : on) : masking.categories?.[each]
        return value === undefined ? [] : [[each, value]]
      }),
    )
    onChange(Object.keys(categories).length === 0 ? { level: masking.level, mode: masking.mode } : { level: masking.level, categories, mode: masking.mode })
  }

  return (
    <section style={styles.field} aria-label="Masking" data-testid="project-settings-masking">
      <span style={styles.label}>Masking</span>
      <div style={styles.toggle}>
        <input
          type="range"
          min={0}
          max={LEVELS.length - 1}
          step={1}
          aria-label="Masking level"
          aria-valuetext={LEVEL_LABELS[masking.level]}
          value={LEVELS.indexOf(masking.level)}
          disabled={disabled}
          style={{ flex: 1 }}
          onChange={(event) => onChange({ level: LEVELS[Number(event.target.value)] ?? 'off', mode: masking.mode })}
        />
        <span data-testid="project-settings-masking-level">{LEVEL_LABELS[masking.level]}</span>
      </div>
      <div role="group" aria-label="Masking categories" style={styles.folders}>
        {CATEGORIES.map((category) => (
          <div key={category} style={styles.toggle}>
            <span>{CATEGORY_LABELS[category]}</span>
            <SettingSwitch label={CATEGORY_LABELS[category]} checked={enabled.has(category)} onChange={(on) => setCategory(category, on)} disabled={disabled} title={readOnly ?? undefined} />
          </div>
        ))}
      </div>
      <div style={styles.toggle}>
        <span style={styles.label}>Detect only</span>
        <SettingSwitch label="Detect only" checked={masking.mode === 'detect'} onChange={(on) => onChange({ ...masking, mode: on ? 'detect' : 'mask' })} disabled={disabled} title={readOnly ?? undefined} />
      </div>
      <span style={styles.hint}>Detect only shows what Masking would hide and sends the text as it is.</span>
      {words === null ? (
        <span style={styles.hint}>The own word list is edited on the Machine of the Project.</span>
      ) : (
        <>
          <label htmlFor={wordsId} style={styles.label}>
            Own words
          </label>
          {words.loaded ? (
            <textarea id={wordsId} rows={4} spellCheck={false} style={{ ...styles.input, height: 'auto', padding: 'var(--space-2)' }} value={words.text} disabled={disabled} onChange={(event) => onWordsChange(event.target.value)} />
          ) : null}
          <span style={styles.hint}>Clients, companies, projects, internal hosts: one a line. Kept on this machine only, not in the Project&apos;s settings file.</span>
          {/* A list that cannot be read is no error of the dialog: the rest saves as before, the field is not shown, or empty for a lost list. */}
          {words.failure === undefined ? null : <span style={styles.hint}>Own words cannot be read: {words.failure}</span>}
        </>
      )}
    </section>
  )
}

/** A date as `YYYY-MM-DD` in the local time of the window. */
function localDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** The state line of "Team reviewer". */
function teamReviewerText(state: TeamReviewerState): string {
  switch (state.status) {
    case 'none':
      return 'Not built'
    case 'built':
      return state.pullRequests === null ? `Built ${localDate(state.builtAt)}` : `Built ${localDate(state.builtAt)}, ${state.pullRequests} PRs`
    case 'short':
      return `Too little history: ${state.substantive} of ${state.threshold}`
    case 'unavailable':
      return `Not available: ${state.reason}`
  }
}

interface CodeStoriesSectionProps {
  /** The Project's repository root, as the Project list of its Machine names it. */
  root: string
  /** As ProjectSettingsProps.machine: the calls go to the Project's Machine. */
  machine: string | null | undefined
  /** Why the Project of a Linked machine is shared read-only; null with full access. */
  readOnly: string | null
}

/** The line of a conflict: the Profile changed since the switch read it, and nothing was written. */
const CODE_STORIES_CHANGED = 'The Profile changed outside worfy: the switch shows what it says now. Nothing was written.'

/**
 * "Code stories for PRs" of Project settings (worfy-code-stories ticket 03): the Profile field `code_stories.pr`,
 * whether the implementer writes a Code story of each ticket's PR. It is the Profile's, not a setting of this
 * window, because the Harness reads only the Profile; absent reads as on. A click writes it at once through main
 * (codeStoriesSetting.set runs `bin/profile-set` with `--expect` and the fingerprint read), as the Eco mode switch
 * does (session/modes/eco-mode.ts), and a refusal stays on screen. Shared read-only, the switch shows the value
 * and is off.
 */
function CodeStoriesSection({ root, machine, readOnly }: CodeStoriesSectionProps) {
  const call: typeof invoke = machine === undefined ? invoke : (channel, ...args) => invokeOn(machine, channel, ...args)
  // undefined while the Profile is being read.
  const [state, setState] = useState<CodeStoriesSettingState>()
  // The value being written; null while no write runs.
  const [writing, setWriting] = useState<boolean | null>(null)
  const [failure, setFailure] = useState<string>()
  const [warning, setWarning] = useState<string>()
  // Counts the reads: a write that did not go through asks for one more.
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    let active = true
    const input = { root }
    void (machine === undefined ? invoke('codeStoriesSetting.read', input) : invokeOn(machine, 'codeStoriesSetting.read', input)).then((result) => {
      if (active) setState(result.ok ? result.value : { available: false, reason: `could not read the Project's Profile: ${result.error}` })
    })
    return () => {
      active = false
    }
  }, [root, machine, generation])

  // The write may have gone through on the Machine of the Project with its answer lost: no guess until read again.
  const readAgain = (): void => {
    setState(undefined)
    setGeneration((count) => count + 1)
  }

  const write = async (next: boolean): Promise<void> => {
    if (state?.available !== true || writing !== null || readOnly !== null) return
    const what = `Code stories were not turned ${next ? 'on' : 'off'}`
    setFailure(undefined)
    setWarning(undefined)
    setWriting(next)
    const result = await call('codeStoriesSetting.set', { root, on: next, expected: state.fingerprint })
    setWriting(null)
    if (!result.ok) {
      setFailure(`${what}: ${result.error}`)
      readAgain()
      return
    }
    const done = result.value
    switch (done.status) {
      case 'saved':
        setState({ available: true, on: done.on, fingerprint: done.fingerprint })
        if (done.warning !== null) setWarning(`Saved. The change was not committed in the Harness home: ${done.warning}`)
        return
      case 'conflict':
        setFailure(CODE_STORIES_CHANGED)
        readAgain()
        return
      case 'busy':
        setFailure(`${what}: another write of the Profile is in progress — try again.`)
        return
      case 'invalid':
        setFailure(`${what}: ${done.reason}`)
        return
      case 'too-old':
        setFailure(`${what}: the Harness is too old. Update it from the version chip in the footer.`)
        return
    }
  }

  const unavailable = state !== undefined && !state.available ? `Not available: ${state.reason}` : null
  const on = writing ?? (state?.available === true ? state.on : true)
  return (
    <section style={styles.field} aria-label="Code stories" data-testid="project-settings-code-stories">
      <div style={styles.toggle}>
        <span style={styles.label}>Code stories for PRs</span>
        <SettingSwitch
          label="Code stories for PRs"
          checked={on}
          onChange={(next) => void write(next)}
          disabled={readOnly !== null || state?.available !== true || writing !== null}
          title={readOnly ?? unavailable ?? undefined}
          testId="project-settings-code-stories-switch"
        />
      </div>
      <span style={styles.hint}>
        {state === undefined
          ? "Reading the Project's Profile…"
          : (unavailable ?? "The implementer writes a short step-by-step story of each ticket's PR. Saved in the Project's Profile at once; applies to the next ticket.")}
      </span>
      {warning === undefined ? null : (
        <span role="status" style={styles.hint}>
          {warning}
        </span>
      )}
      {failure === undefined ? null : (
        <span role="alert" style={styles.error}>
          {failure}
        </span>
      )}
    </section>
  )
}

/** What a button of "Team reviewer" does or did. */
interface ReviewerWork {
  /** main has not answered yet. */
  busy: boolean
  /** "Build" or "Update" started its Session, and the window stayed open. */
  started: boolean
  failure: string | undefined
}

const NO_REVIEWER_WORK: ReviewerWork = { busy: false, started: false, failure: undefined }

interface TeamReviewerSectionProps {
  projectId: string
  /** As ProjectSettingsProps.machine: the calls go to the Project's Machine. */
  machine: string | null | undefined
  /** A Project of a Linked machine shared read-only: the state shows, the buttons do not. */
  readOnly: boolean
  /** General has edits not saved: the line of a started Session says how to leave with them. */
  edited: boolean
  /** What main last said of the reviewer; undefined — not read yet. */
  state: TeamReviewerState | undefined
  onState: (state: TeamReviewerState) => void
  work: ReviewerWork
  onWork: (work: ReviewerWork) => void
  /** "Build" or "Update" was answered: undefined — its Session started, else why not. */
  onBuilt: (refused: string | undefined) => void
}

/**
 * "Team reviewer" of Project settings (worfy-human-review ticket 09): the reviewer skill in the team's
 * voice that the generator /worfy:human-review-setup builds from the Project's pull request history
 * and keeps in the private folder of its Profile (projects.reviewer.get reads it). "Build" starts a new
 * Session with the generator; once built, "Update" (worfy-human-review ticket 10) starts it with
 * --refresh, which reads the pull requests since and shows the diff of the rules before it replaces
 * anything. "Delete" erases the private folder after a confirmation.
 */
function TeamReviewerSection({ projectId, machine, readOnly, edited, state, onState, work, onWork, onBuilt }: TeamReviewerSectionProps) {
  const call: typeof invoke = machine === undefined ? invoke : (channel, ...args) => invokeOn(machine, channel, ...args)
  // Why the state could not be read.
  const [unread, setUnread] = useState<string>()
  const [confirming, setConfirming] = useState(false)
  const { busy, started } = work
  const failure = work.failure ?? unread

  useEffect(() => {
    let active = true
    const id = { id: projectId }
    void (machine === undefined ? invoke('projects.reviewer.get', id) : invokeOn(machine, 'projects.reviewer.get', id)).then((result) => {
      if (!active) return
      if (result.ok) onState(result.value)
      else setUnread(result.error)
    })
    return () => {
      active = false
    }
  }, [projectId, machine, onState])

  const build = async (): Promise<void> => {
    onWork({ ...work, busy: true })
    const result = await call('projects.reviewer.build', state?.status === 'built' ? { id: projectId, refresh: true } : { id: projectId })
    if (!result.ok) return onBuilt(result.error)
    // The other windows close their offer by main's event; this one does not wait for it, and an older main on a Linked
    // machine sends none. A Project of another Machine than the window's has no offer here.
    if (machine === undefined || machine === windowMachine()) closeReviewOffer(projectId)
    onBuilt(undefined)
  }

  const remove = async (): Promise<void> => {
    onWork({ ...work, busy: true })
    const result = await call('projects.reviewer.delete', { id: projectId })
    onWork({ busy: false, started, failure: result.ok ? undefined : result.error })
    setConfirming(false)
    if (result.ok) {
      setUnread(undefined)
      onState(result.value)
    }
  }

  const buttons = !readOnly && state !== undefined && state.status !== 'unavailable'
  return (
    <section style={styles.field} aria-label="Team reviewer" data-testid="team-reviewer">
      <span style={styles.label}>Team reviewer</span>
      <span data-testid="team-reviewer-state" data-status={state?.status}>
        {state === undefined ? (failure === undefined ? 'Loading…' : '') : teamReviewerText(state)}
      </span>
      <span style={styles.hint}>A review skill in your team&apos;s voice, built from the pull request history. Its files stay in the Profile folder on {machineWords(machine)}.</span>
      {buttons && !confirming ? (
        <div style={styles.actions}>
          <Button disabled={busy} onClick={() => void build()}>
            {state.status === 'built' ? 'Update' : 'Build'}
          </Button>
          <Button disabled={busy || state.status === 'none'} onClick={() => setConfirming(true)}>
            Delete
          </Button>
        </div>
      ) : null}
      {buttons && confirming ? (
        <div style={styles.actions} role="group" aria-label="Delete the team reviewer">
          <span style={styles.hint}>Delete the team reviewer? Its files in the Profile folder are erased.</span>
          <Button disabled={busy} onClick={() => void remove()}>
            Delete
          </Button>
          <Button disabled={busy} onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </div>
      ) : null}
      {started ? (
        <span role="status" style={styles.hint}>
          The Session has started on the Canvas. {edited ? 'Save or Cancel your changes to see it.' : 'Close this window to see it.'}
        </span>
      ) : null}
      {failure !== undefined ? (
        <span role="alert" style={styles.error}>
          {failure}
        </span>
      ) : null}
    </section>
  )
}

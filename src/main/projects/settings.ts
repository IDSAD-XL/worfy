// A Project's settings (`<Project data folder>/settings.json`): the action templates, for
// Windows the shell of the Terminals, the Default vendor, the answer to the team reviewer's
// offer (worfy-human-review ticket 09), the date of the last reminder to update it (ticket 10),
// the folders a Product Session may also write in (worfy-polish ticket 82), the Integrations of
// the Machine the Project uses (worfy-integrations ticket 03) and the Assistant's rules of the Project
// (worfy-assistant ticket 07) and the Vendor account of each Vendor (worfy-accounts ticket 05).
// The schema and the defaults live in src/shared/projects/action-templates.ts. The defaults are
// those of the Harness found on the machine (src/main/harness/locate.ts, worfy-harness ticket 12),
// looked up again on every call unless the caller names it.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_MASKING,
  defaultProjectSettings,
  LATER_ACTIONS,
  migrateProjectSettings,
  ownWordList,
  projectMasking,
  projectSettingsSchema,
  savedProjectSettingsSchema,
  type HarnessKind,
  type HumanReviewSettings,
  type ProjectMasking,
  type ProjectSettings,
  type ProjectSettingsInput,
} from '../../shared/projects/action-templates'
import type { ProjectRule } from '../../shared/assistant/duties'
import { projectEntryOf, type Integration, type ProjectIntegration } from '../../shared/integrations/types'
import { enabledCategories } from '../../shared/masking/categories'
import { OwnWordsLost, type ReadMaskingSettings, saveAgain, storeRefused } from '../../shared/masking/unreadable'
import type { VendorId } from '../../shared/vendors/vendor'
import { currentHarness } from '../harness/locate'
import { copyAside, readJsonFile, setAsidesOf, writeJsonFile } from '../storage/json-file'
import { parseJsonText } from '../storage/json-text'

export function settingsPath(projectDataDir: string): string {
  return join(projectDataDir, 'settings.json')
}

/**
 * The saved settings, or the defaults when there are none (or they were unreadable and set aside).
 * A saved template equal to any default an action has had reads as the default of `harness`
 * (migrateProjectSettings); the file is not rewritten here, the next save writes it.
 */
export function readProjectSettings(projectDataDir: string, harness: HarnessKind = currentHarness().kind): ProjectSettings {
  const saved = readJsonFile(settingsPath(projectDataDir), savedProjectSettingsSchema)
  return saved === undefined ? defaultProjectSettings(harness) : migrateProjectSettings(saved, harness)
}

/**
 * Whether settings.json holds a `masking` this build cannot read, of a later build or a hand edit: readProjectSettings
 * leaves it out as if nothing was chosen, and the level may have hidden more than the default (worfy-polish ticket 437).
 */
function unknownMasking(projectDataDir: string): boolean {
  if (!existsSync(settingsPath(projectDataDir))) return false
  const saved: unknown = parseJsonText(readFileSync(settingsPath(projectDataDir), 'utf8'))
  const masking = typeof saved === 'object' && saved !== null && 'masking' in saved ? saved.masking : undefined
  return !projectSettingsSchema.shape.masking.safeParse(masking).success
}

/** Writes settings.json. A `masking` nobody can read is kept in a copy set aside: without it the choice would read as never made. */
function writeSettings(projectDataDir: string, settings: ProjectSettings): void {
  if (settings.masking === undefined && unknownMasking(projectDataDir)) copyAside(settingsPath(projectDataDir))
  writeJsonFile(settingsPath(projectDataDir), projectSettingsSchema, settings)
}

/**
 * Saves the settings; a template with an unknown placeholder throws and nothing is written. Settings
 * without `gateQueue` (a Linked machine on a build from before "Process gate queue"), without `prReply`
 * (one from before "Draft replies", worfy-pr-inbox ticket 04) or without `fixChecks`, `resolveConflicts` and
 * `addressComments` (one from before worfy-pr-follow ticket 01) — LATER_ACTIONS — keep the saved template, or the
 * default when none is saved. Settings without `defaultVendor` keep the saved one (a
 * Linked machine on a build from before the field), and `defaultVendor: null` clears it: "Default
 * vendor" set back to none in Project settings (worfy-multi-vendor ticket 24). Settings without
 * `humanReview` keep the saved one: "Save" of Project settings does not send it. Settings without
 * `productWriteFolders` keep the saved list (worfy-polish ticket 82), and the folders of
 * `productWriteFoldersRemoved` leave it: "Save" sends the folders removed in the dialog, so one «Always
 * allow» added meanwhile stays. Settings without `prInbox` keep the saved one too (worfy-pr-inbox ticket 02):
 * a save that does not know the switch does not turn the PR inbox back on. Settings without `masking` keep the saved
 * one as well (worfy-prompt-privacy ticket 05). The Integrations the Project uses (`integrations`, worfy-integrations ticket 03) always
 * stay as saved: only writeProjectIntegrations changes them. So do the Assistant's rules (`assistantRules`, worfy-assistant
 * ticket 07): only writeProjectAssistantRules changes them. So does the Project's Vendor account of each Vendor
 * (`vendorAccounts`, worfy-accounts ticket 05): only writeProjectVendorAccounts changes it.
 */
export function writeProjectSettings(projectDataDir: string, settings: ProjectSettingsInput, harness: HarnessKind = currentHarness().kind): ProjectSettings {
  let saved: ProjectSettings | undefined
  const read = (): ProjectSettings => (saved ??= readProjectSettings(projectDataDir, harness))
  const later = Object.fromEntries(LATER_ACTIONS.map((action) => [action, settings.actionTemplates[action] ?? read().actionTemplates[action]])) as Record<(typeof LATER_ACTIONS)[number], string>
  const { defaultVendor: asked, humanReview: review, prInbox: askedInbox, ...rest } = settings
  const defaultVendor = asked === null ? undefined : (asked ?? read().defaultVendor)
  const humanReview = review ?? read().humanReview
  const { productWriteFolders: listed, productWriteFoldersRemoved: removed = [], ...others } = rest
  const productWriteFolders = (listed ?? read().productWriteFolders)?.filter((folder) => !removed.includes(folder))
  const prInbox = askedInbox ?? read().prInbox
  // Masking absent keeps the saved one (worfy-prompt-privacy ticket 05): a save that does not know it turns nothing off.
  const masking = others.masking ?? read().masking
  // `integrations` of the input is never written here: only writeProjectIntegrations changes the field.
  const integrations = read().integrations
  // Nor is `vendorAccounts` (worfy-accounts ticket 05): only writeProjectVendorAccounts changes the account of a Project,
  // so a client that does not know the field, or sends an old value of it, never moves the Project to another account.
  // Absent from the file, it stays absent: a key left undefined is not written.
  writeSettings(projectDataDir, {
    ...others,
    vendorAccounts: read().vendorAccounts,
    // `assistantRules` of the input is never written here either: only writeProjectAssistantRules changes the field.
    assistantRules: read().assistantRules,
    ...(defaultVendor === undefined ? {} : { defaultVendor }),
    ...(humanReview === undefined ? {} : { humanReview }),
    ...(productWriteFolders === undefined ? {} : { productWriteFolders }),
    ...(prInbox === undefined ? {} : { prInbox }),
    ...(masking === undefined ? {} : { masking }),
    integrations,
    actionTemplates: { ...settings.actionTemplates, ...later },
  })
  return readProjectSettings(projectDataDir, harness)
}

/**
 * The Integrations of the Machine this Project uses (worfy-integrations ticket 03, ADR-0111): the field
 * `integrations` of its settings.json; empty for a file saved before the field, and for one whose field does not read.
 */
export function readProjectIntegrations(projectDataDir: string, harness: HarnessKind = currentHarness().kind): ProjectIntegration[] {
  return readProjectSettings(projectDataDir, harness).integrations ?? []
}

/**
 * Writes the Integrations this Project uses and keeps every other setting as it is saved. Only the Project's
 * settings.json is written: never the Profile, the repository, `~/.claude.json`, `.mcp.json` or Codex's
 * `config.toml`, in Full and Silent mode alike. Returns the list as saved.
 */
export function writeProjectIntegrations(projectDataDir: string, integrations: readonly ProjectIntegration[], harness: HarnessKind = currentHarness().kind): ProjectIntegration[] {
  const current = readProjectSettings(projectDataDir, harness)
  writeSettings(projectDataDir, { ...current, integrations: [...integrations] })
  for (const listener of integrationsWritten) listener()
  return readProjectIntegrations(projectDataDir, harness)
}

const integrationsWritten = new Set<() => void>()

/** Calls back after each write of the Integrations a Project uses: one may be off by then (worfy-jira ticket 03). For the life of the app. */
export function onProjectIntegrations(listener: () => void): void {
  integrationsWritten.add(listener)
}

/**
 * Turns the Tools filter of `integration` from All to Read only for this Project's Sessions (worfy-jira ticket 04): what
 * the first Start work does, once. An Integration «On in: all» with no entry of the Project's gets one; the person's own
 * list of names, and Read only, stay. False when the Project does not have the Integration at all: nothing was decided.
 */
export function limitToReading(projectDataDir: string, integration: Pick<Integration, 'id' | 'onIn'>, harness: HarnessKind = currentHarness().kind): boolean {
  const entries = readProjectIntegrations(projectDataDir, harness)
  const entry = projectEntryOf(integration, entries)
  if (entry?.tools === 'all') {
    const next: ProjectIntegration = { ...entry, tools: 'read-only' }
    writeProjectIntegrations(projectDataDir, entries.some((each) => each.id === entry.id) ? entries.map((each) => (each.id === entry.id ? next : each)) : [...entries, next], harness)
  }
  return entry !== null
}

/**
 * The Vendor accounts this Project names (worfy-accounts ticket 05), one per Vendor: the field `vendorAccounts` of its
 * settings.json; empty for a file saved before the field. A Vendor it does not name uses its first account
 * (projectVendorAccount, src/shared/projects/action-templates.ts).
 */
export function readProjectVendorAccounts(projectDataDir: string, harness: HarnessKind = currentHarness().kind): Partial<Record<VendorId, string>> {
  return readProjectSettings(projectDataDir, harness).vendorAccounts ?? {}
}

/**
 * Names the Vendor account of each Vendor of `accounts` for this Project, keeps the other Vendors' and every other
 * setting as saved. Only the Project's settings.json in worfy's data folder is written. Whether the account exists and
 * whether the Project's Sessions may go on are the caller's: src/main/projects/accounts.ts. Returns the field as saved.
 */
export function writeProjectVendorAccounts(projectDataDir: string, accounts: Partial<Record<VendorId, string>>, harness: HarnessKind = currentHarness().kind): Partial<Record<VendorId, string>> {
  const current = readProjectSettings(projectDataDir, harness)
  writeSettings(projectDataDir, { ...current, vendorAccounts: { ...current.vendorAccounts, ...accounts } })
  return readProjectVendorAccounts(projectDataDir, harness)
}

/**
 * The Masking of this Project (worfy-prompt-privacy ticket 05): DEFAULT_MASKING until the person changes it. That is
 * the migration of ticket 09: a Project connected before it has no `masking` field unless the person chose, so it
 * reads «Secrets» like a new one, with settings.json left as it is; a saved choice, Off included, is kept.
 */
export function readProjectMasking(projectDataDir: string, harness: HarnessKind = currentHarness().kind): ProjectMasking {
  return projectMasking(readProjectSettings(projectDataDir, harness))
}

/**
 * Where a Project's own word list is kept: the Masking store of worfy-prompt-privacy ticket 04 (src/main/masking/store.ts),
 * a 0600 file in worfy's data folder, never the Project's settings.json (advisor's decision 6). This is the part of
 * that store the settings use.
 */
export interface ProjectWordStore {
  /** The list of Project `projectId`; empty when it has none. Throws when it cannot be read or was lost. */
  words(projectId: string): string[]
  /** Saves the list; an empty one removes the Project's entry. */
  setWords(projectId: string, words: readonly string[]): void
}

/** The most words of an own word list, and characters of one, that a person may add in Project settings. */
const MAX_WORDS = 1000
const MAX_WORD_CHARS = 200

/**
 * Why `words` cannot be the own word list of Project `projectId` after an edit in Project settings; null when they can. What the
 * list has already stays, whatever its length: «Always mask» puts whole keys on it, past the thousandth word too. The reason
 * names no word: it is a value to hide.
 */
export function wordsRefusal(store: ProjectWordStore, projectId: string, words: readonly string[]): string | null {
  const now = ownWordList(words)
  let saved = new Set<string>()
  try {
    saved = new Set(ownWordList(store.words(projectId)))
  } catch (error) {
    // A lost list is saved anew.
    if (!(error instanceof OwnWordsLost)) throw error
  }
  const added = now.filter((word) => !saved.has(word))
  if (added.some((word) => word.length > MAX_WORD_CHARS)) return `An own word is at most ${String(MAX_WORD_CHARS)} characters; «Always mask» in a Session takes a longer one.`
  if (added.length > 0 && now.length > MAX_WORDS) return `The own word list is at most ${String(MAX_WORDS)} words.`
  return null
}

/** Saves the own word list of Project `projectId` as ownWordList keeps it, and answers it as saved. */
export function writeProjectWords(store: ProjectWordStore, projectId: string, words: readonly string[]): string[] {
  store.setWords(projectId, ownWordList(words))
  return store.words(projectId)
}

/**
 * The set-aside settings.json a choice of Masking may be lost with, and how: one that is no JSON object, so nobody can
 * say what stood there, or one with a `masking` field. Null when none lies there: a file set aside for another reason, with
 * no choice in it, loses none.
 */
function lostChoice(projectDataDir: string): string | null {
  for (const name of setAsidesOf(settingsPath(projectDataDir))) {
    const damaged = `settings.json was damaged and is kept as ${name}`
    const text = readFileSync(join(projectDataDir, name), 'utf8')
    let saved: unknown
    try {
      saved = parseJsonText(text)
    } catch {
      return damaged
    }
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return damaged
    // Only its Masking could not be read: the copy writeSettings kept.
    if ('masking' in saved) return savedProjectSettingsSchema.safeParse(saved).success ? `settings.json held a level, a category or a mode worfy did not know and is kept as ${name}` : damaged
  }
  return null
}

/** How the choice of Masking was lost, when settings.json, read just now, gives none; null when none was made. */
function lostMasking(projectDataDir: string): string | null {
  if (unknownMasking(projectDataDir)) return 'settings.json holds a level, a category or a mode this version of worfy does not know'
  return lostChoice(projectDataDir)
}

/**
 * The settings the Masking engine takes for this Project (src/shared/masking/engine.ts): level, categories and mode
 * from settings.json, the own words from `store`. What Session.send reads before it masks a message (ticket 03). Throws
 * when they cannot be read, a damaged settings.json included, also once it was set aside: DEFAULT_MASKING is for a
 * Project with no choice saved, not for one whose choice is lost (lostMasking). So until Masking is saved again
 * (worfy-polish ticket 427). Own words that are lost, or that this Project does not hide and cannot be read, are
 * `ownWordsLost`: what hides none of them goes on (worfy-polish ticket 437). `listed`: whether the Project is in the
 * list still, for what the person can do (saveAgain).
 */
export function projectMaskingSettings(projectDataDir: string, projectId: string, store: ProjectWordStore, harness: HarnessKind = currentHarness().kind, listed = true): ReadMaskingSettings {
  const { masking } = readProjectSettings(projectDataDir, harness)
  const lost = masking === undefined ? lostMasking(projectDataDir) : null
  if (lost !== null) throw new Error(`${lost}. ${saveAgain('Masking', listed)}`)
  const chosen = masking ?? DEFAULT_MASKING
  try {
    return { ...chosen, ownWords: store.words(projectId) }
  } catch (error) {
    if (error instanceof OwnWordsLost) return { ...chosen, ownWordsLost: `${error.reason}. ${saveAgain('Own words', listed)}` }
    // A file the system refuses for now is read again by the caller (readAgain).
    const refused = storeRefused(error)
    if (enabledCategories(chosen.level, chosen.categories).has('ownWords')) throw refused
    return { ...chosen, ownWordsLost: refused.message }
  }
}

/**
 * The settings of a Save in Project settings: with the default Masking written out when the saved choice was lost
 * (lostMasking) and the person leaves the default the window shows. That is a choice again, and messages go.
 */
export function savedByHand(projectDataDir: string, settings: ProjectSettingsInput, harness: HarnessKind = currentHarness().kind): ProjectSettingsInput {
  if (settings.masking !== undefined || readProjectSettings(projectDataDir, harness).masking !== undefined) return settings
  return lostMasking(projectDataDir) === null ? settings : { ...settings, masking: DEFAULT_MASKING }
}

/** The Assistant's rules of this Project (worfy-assistant ticket 07): empty for a file saved before the field. */
export function readProjectAssistantRules(projectDataDir: string, harness: HarnessKind = currentHarness().kind): ProjectRule[] {
  return readProjectSettings(projectDataDir, harness).assistantRules ?? []
}

/**
 * Writes the Assistant's rules of this Project and keeps every other setting as it is saved. Only the Project's
 * settings.json in worfy's data folder is written, never the repository. Returns the rules as saved.
 */
export function writeProjectAssistantRules(projectDataDir: string, rules: readonly ProjectRule[], harness: HarnessKind = currentHarness().kind): ProjectRule[] {
  const current = readProjectSettings(projectDataDir, harness)
  writeSettings(projectDataDir, { ...current, assistantRules: [...rules] })
  return readProjectAssistantRules(projectDataDir, harness)
}

/**
 * Records the answer to the team reviewer's offer (worfy-human-review ticket 09) and keeps every
 * other setting as it is saved: `"later"` — the offer made after the Project was added is not made
 * again. Returns the settings as saved.
 */
export function writeHumanReviewOffer(projectDataDir: string, offer: NonNullable<HumanReviewSettings['offer']>, harness: HarnessKind = currentHarness().kind): ProjectSettings {
  const current = readProjectSettings(projectDataDir, harness)
  return writeProjectSettings(projectDataDir, { ...current, humanReview: { ...current.humanReview, offer } }, harness)
}

/**
 * Records when the reminder to update the team reviewer was shown (worfy-human-review ticket 10), as
 * an ISO date, and keeps every other setting as it is saved. Returns the settings as saved.
 */
export function writeHumanReviewReminder(projectDataDir: string, at: Date, harness: HarnessKind = currentHarness().kind): ProjectSettings {
  const current = readProjectSettings(projectDataDir, harness)
  return writeProjectSettings(projectDataDir, { ...current, humanReview: { ...current.humanReview, remindedAt: at.toISOString() } }, harness)
}

/**
 * Adds `folder` to «Product Session may also write here» (worfy-polish ticket 82: «Always allow in
 * <folder>» of a Product Session's write outside its folder) and keeps every other setting as it is
 * saved; a folder already listed is not added twice. Returns the settings as saved.
 */
export function addProductWriteFolder(projectDataDir: string, folder: string, harness: HarnessKind = currentHarness().kind): ProjectSettings {
  const current = readProjectSettings(projectDataDir, harness)
  const listed = current.productWriteFolders ?? []
  if (listed.includes(folder)) return current
  return writeProjectSettings(projectDataDir, { ...current, productWriteFolders: [...listed, folder] }, harness)
}

/**
 * Writes the defaults for a Project that has no settings yet. They are written once, when the
 * Project is added, so a later change of the defaults does not silently rewrite the owner's own
 * templates; a written default still follows the Harness, as readProjectSettings says.
 */
export function ensureProjectSettings(projectDataDir: string, harness: HarnessKind = currentHarness().kind): void {
  if (!existsSync(settingsPath(projectDataDir))) writeProjectSettings(projectDataDir, defaultProjectSettings(harness), harness)
}

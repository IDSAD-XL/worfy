// What a card says of a change (worfy-polish ticket 557, point 6): main reads the input that will run and the state now,
// and says it in the words of the window. The model has no part in it: no text of its own reaches the card but what stands
// in the input, which is what will run.
//
// Words of its own have the changes people ask for most: a Schedule, a setting, the archive, a new Session, a message to
// one, a Habit, the trash, a Project. Any other function gets the general card: the words of its name, the first sentence
// of its comment, and each field of its input — with the value now beside it, when a function named like it reads that
// (`x.set` with `x.get`, `x.read` or `x.state`).
//
// - An id is shown by the name worfy has for it. What a person cannot tell from the card is refused, not shown bare: a
//   permission request that is no longer open, a Session nobody knows.
// - A change with more to it than its fields says so in the note: a Schedule that stops until its next Accept, a Canvas
//   that is lost. What cannot be written by this function (the Vendor account of a Project among its settings) is
//   refused with the name of the one that writes it.
// - A field by which something is lost, or goes out as it is, and a value that allows an agent or a Machine more,
//   says so in words, those of the window where it has them: `asIs`, the Masking of one message, Auto-approval, WORDS. One
//   that answers a question of the handler is not here at all: the handler asks, and the card shows its question (yes.ts).
// - Undo is offered only when it puts back all of it, and `still` holds it to what Accept left.
import type { z } from 'zod'
import { consentChanges, limitsWords, needsAcceptLine, scheduleChangeRows, type ScheduleChangeProposal } from '../../../shared/assistant/schedule-proposal'
import type { CardRow, Reading } from '../../../shared/assistant/change-cards'
import { pathWords, settingLabel, valueWords } from '../../../shared/assistant/change-labels'
import { APPROVE_ALL_ALLOWS, APPROVE_ALL_SAYS, APPROVE_ALL_STAYS, approveAllCovers, AUTO_APPROVAL_LABELS, AUTO_APPROVAL_TITLES } from '../../../shared/autopilot/auto-approval-words'
import { parseChatCommand, type ChatCommand } from '../../../shared/autopilot/chat-command'
import { INTEGRATION_AUTOPILOT_HINT } from '../../../shared/integrations/types'
import type { InvokeChannel, InvokeInput, InvokeName, InvokeOutput, IpcContract } from '../../../shared/ipc/channels'
import { ACCESS_HINT, ACCESS_LABEL, ACCESS_LEVEL_HINTS, ACCESS_LEVEL_LABELS, accessLevelSchema } from '../../../shared/ipc/link'
import { TERMINAL_NODE_KIND } from '../../../shared/ipc/terminal'
import type { LayoutNode } from '../../../shared/layout/types'
import { enabledCategories, type MaskingCategory } from '../../../shared/masking/categories'
import { projectMasking, type ProjectMasking } from '../../../shared/projects/action-templates'
import { describeRule } from '../../../shared/schedules/recurrence'
import { PRODUCT_SESSION_VENDOR } from '../../../shared/ipc/sessions'
import type { ScheduleFields } from '../../../shared/schedules/schedule'
import { CLAUDE_CAPABILITIES } from '../../../shared/vendors/capabilities'
import { vendorLabel } from '../../../shared/vendors/vendor'
import { CallRefused } from './calls'
import { firstSentence } from './catalog'
import { YES_FIELDS } from './yes'

/** A function that takes a change back, and how to tell that nobody changed the same since. */
export interface UndoCall {
  channel: string
  input?: unknown
  /** The function that reads what the change wrote, and what it answered of it right after Accept; null when the undo checks for itself. */
  still: Still | null
  /**
   * Fields of `settings` in the input that this change did not write, but the function wants: taken from what `still` reads
   * at the moment of the Undo, so that what the person wrote there since stays.
   */
  fresh?: string[] | undefined
}

/** The fields a change wrote, `value`: of what `channel` answers, or — with `of` — of the one with that id in a list of the answer. */
interface Still {
  channel: string
  input?: unknown
  of?: { list: string; id: string } | undefined
  value: string
}

export interface Presented extends Reading {
  /** How to take it back, asked once it ran, with its answer; null when there is no function for it. */
  undo: ((output: unknown) => Promise<UndoCall | null> | UndoCall | null) | null
  /** What of it really happened, read once it ran, and what stayed as it was; null when the title says it. */
  became: (() => Promise<{ title: string; list: string[]; note: string | null }>) | null
  /** Nothing would change: every value is already so. */
  same: boolean
  /** The Projects it is about, by their ids on the Machine of the change: that of a Schedule before a move, then after it. */
  projects: string[]
}

export interface PresentDeps {
  /** The name of the Linked machine the change goes to; null — this Machine. */
  machine: string | null
  /** What a function that reads answers now, on the Machine of the change; null when it is not there or refuses. */
  read(channel: string, input: unknown): Promise<unknown>
  /** What the comment of a channel says. */
  about(channel: string): Promise<string>
  /** Whether worfy has a function of this name. */
  has(channel: string): boolean
  /** Whether a function would take this input: an Undo is promised only then. */
  valid(channel: string, input: unknown): Promise<boolean>
}

/** The input of a channel as its handler reads it. */
type Parsed<K extends InvokeName> = z.output<IpcContract[K]['input']>

type Presenter<K extends InvokeName> = (input: Parsed<K>, deps: PresentDeps) => Promise<Partial<Presented> & { title: string }>

const RETURNS = 'You can undo it here.'
const STAYS_GONE = 'This cannot be undone.'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

async function read<K extends InvokeName>(deps: PresentDeps, channel: K, input: InvokeInput<K>): Promise<InvokeOutput<K> | null> {
  return (await deps.read(channel, input)) as InvokeOutput<K> | null
}

async function projectName(deps: PresentDeps, id: string): Promise<string> {
  const projects = await read(deps, 'projects.list', undefined)
  const found = projects?.projects.find((project) => project.id === id)
  // The Projects are read, and this one is not among them: the handler would refuse it, or work somewhere nobody meant.
  if (projects !== null && found === undefined) throw new CallRefused(`No Project with id ${id}. Its Projects: ${projects.projects.map((project) => `${project.name} (${project.id})`).join(', ') || 'none'}.`)
  return found?.name ?? id
}

const nodeTitle = (node: LayoutNode | undefined, id: string): string => {
  const title = node?.data.title ?? node?.data.text
  const line = typeof title === 'string' ? title.split('\n').find((each) => each.trim() !== '') : undefined
  return line === undefined ? (node === undefined ? id : `${node.kind} ${id.slice(0, 8)}`) : line.slice(0, 120)
}

const nodesOf = async (deps: PresentDeps, projectId: string): Promise<ReadonlyMap<string, LayoutNode>> => new Map((await read(deps, 'layout.get', { projectId }))?.layout.nodes.map((node) => [node.id, node]) ?? [])

const row = (label: string, after: string, before: string | null = null): CardRow => ({ label, before, after })

// ── Schedules ────────────────────────────────────────────────────────────────────────────────────

const SCHEDULES = { kind: 'schedules' } as const

async function scheduleOf(deps: PresentDeps, id: string): Promise<InvokeOutput<'schedules.list'>['schedules'][number]> {
  const found = (await read(deps, 'schedules.list', undefined))?.schedules.find((schedule) => schedule.id === id)
  if (found === undefined) throw new CallRefused(`No Schedule with id ${id}: read schedules.list.`)
  return found
}

const fieldsOf = ({ name, projectId, vendor, model, modelAlias, prompt, rule, limits }: ScheduleFields): ScheduleFields => ({ name, projectId, vendor, model, modelAlias, prompt, rule, limits })

async function scheduleChange(deps: PresentDeps, id: string, change: Pick<ScheduleChangeProposal, 'action' | 'fields'>): Promise<{ name: string; rows: CardRow[] }> {
  const schedule = await scheduleOf(deps, id)
  const projects = (await read(deps, 'projects.list', undefined))?.projects ?? []
  return { name: schedule.name, rows: scheduleChangeRows(schedule, change, (projectId) => projects.find((project) => project.id === projectId)?.name ?? projectId) }
}

/** The alias that leads to the model of each run: it may lead to another one than the model beside it. */
const ALIAS = 'Alias of the model'

/** Save of a Schedule: Undo writes the fields back. Another Prompt, Project, Vendor or model ends the consent, for good. */
async function scheduleEdit(id: string, fields: Partial<ScheduleFields>, deps: PresentDeps): Promise<Partial<Presented> & { title: string }> {
  const before = await scheduleOf(deps, id)
  const { name, rows } = await scheduleChange(deps, id, { action: 'edit', fields })
  if (fields.modelAlias !== undefined && !sameValue(fields.modelAlias, before.modelAlias)) rows.push(row(ALIAS, valueWords(fields.modelAlias), valueWords(before.modelAlias)))
  const keys = Object.keys(fields).filter((key) => fields[key as keyof ScheduleFields] !== undefined)
  const consent = needsAcceptLine(consentChanges(before, fields))
  const stops = consent === null ? null : `${consent}: ${before.state === 'Active' ? 'it stops running until you accept it in Schedules' : 'it runs only once you accept it in Schedules'}. Undo puts the fields back, and that Accept is needed all the same.`
  return {
    title: `Change the schedule «${name}»`,
    rows,
    link: SCHEDULES,
    note: stops ?? RETURNS,
    same: rows.length === 0,
    undo: async () => ({ channel: 'schedules.update', input: { id, fields: pick(fieldsOf(before), keys) }, still: await listed(deps, 'schedules.list', undefined, 'schedules', id, [...keys, 'acceptedAt']) }),
  }
}

/** Accept of a Schedule: consent to all of it, so every field is there, changed or not. */
async function scheduleAccept(id: string, fields: ScheduleFields, deps: PresentDeps): Promise<Partial<Presented> & { title: string }> {
  const before = await scheduleOf(deps, id)
  const project = await projectName(deps, fields.projectId)
  const was = before.projectId === fields.projectId ? project : ((await read(deps, 'projects.list', undefined))?.projects.find((each) => each.id === before.projectId)?.name ?? before.projectId)
  const field = (label: string, after: string, now: string): CardRow => row(label, after, after === now ? null : now)
  const rows = [
    field('Name', fields.name, before.name),
    field('Project', project, was),
    field('Vendor', vendorLabel(fields.vendor), vendorLabel(before.vendor)),
    field('Model', fields.model, before.model),
    ...(fields.modelAlias === null && before.modelAlias === null ? [] : [field(ALIAS, valueWords(fields.modelAlias), valueWords(before.modelAlias))]),
    field('When', describeRule(fields.rule), describeRule(before.rule)),
    field('Limits', limitsWords(fields.limits), limitsWords(before.limits)),
    field('Prompt', fields.prompt, before.prompt),
    ...(before.state === 'Needs Accept' ? [row('State', before.paused === null ? 'Active' : 'Paused', before.state)] : []),
  ]
  return {
    title: `Accept the schedule «${before.name}»`,
    rows,
    link: SCHEDULES,
    note: 'Your Accept is the consent to this Prompt, Project, Vendor and model: its runs start by it without asking. It cannot be undone here; Pause in Schedules stops them.',
    same: before.state !== 'Needs Accept' && rows.every((each) => each.before === null),
  }
}

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────

type Path = readonly string[]

/** The leaves of a value: an object opens into its fields, a list stays whole. */
function leaves(value: unknown, path: Path = []): { path: Path; value: unknown }[] {
  if (!isRecord(value)) return [{ path, value }]
  return Object.entries(value).flatMap(([key, inner]) => (inner === undefined ? [] : leaves(inner, [...path, key])))
}

const at = (value: unknown, path: Path): unknown => path.reduce<unknown>((inner, key) => (isRecord(inner) ? inner[key] : undefined), value)

/** The fields `keys` of `value`, those it has. */
const pick = (value: unknown, keys: readonly string[]): Record<string, unknown> => (isRecord(value) ? Object.fromEntries(keys.filter((key) => key in value).map((key) => [key, value[key]])) : {})

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The leaves of `after` that differ from `now`, each with what is there now: undefined when nothing is. */
const changedLeaves = (after: unknown, now: unknown): { path: Path; value: unknown; before: unknown }[] =>
  leaves(after).flatMap(({ path, value }) => {
    const before = at(now, path)
    return sameValue(before, value) ? [] : [{ path, value, before }]
  })

/** Their rows, named as the window names them; a setting nobody chose is «not set»: worfy goes by its default. */
const settingRows = (after: unknown, now: unknown): CardRow[] => changedLeaves(after, now).map(({ path, value, before }) => row(settingLabel(path), valueWords(value, path), before === undefined ? 'not set' : valueWords(before, path)))

/** Fields `projects.settings.set` takes and never writes, and what does. */
const WRITTEN_ELSEWHERE = {
  vendorAccounts: 'projects.accounts.set moves the Project to another Vendor account',
  integrations: 'integrations.setEnabled, integrations.setTools and integrations.setAutopilot change the Integrations of a Project',
  assistantRules: 'the rules of Assistant for a Project are proposed with your own tools; assistant.forgetRule takes one away',
} as const

async function projectSettings(id: string, settings: Parsed<'projects.settings.set'>['settings'], deps: PresentDeps): Promise<Partial<Presented> & { title: string }> {
  const name = await projectName(deps, id)
  const now = await read(deps, 'projects.settings.get', { id })
  if (now === null) throw new CallRefused(`The settings of ${name} could not be read.`)
  for (const [key, instead] of Object.entries(WRITTEN_ELSEWHERE)) {
    const asked = settings[key as keyof typeof WRITTEN_ELSEWHERE]
    if (asked !== undefined && !sameValue(asked, now[key as keyof typeof WRITTEN_ELSEWHERE])) throw new CallRefused(`projects.settings.set does not write ${key}: ${instead}.`)
  }
  // What will stand there: the folders taken away are out of the list.
  const { productWriteFoldersRemoved: removed = [], ...given } = omit(settings, Object.keys(WRITTEN_ELSEWHERE)) as typeof settings
  const folders = (given.productWriteFolders ?? now.productWriteFolders)?.filter((folder) => !removed.includes(folder))
  const after: Record<string, unknown> = { ...given, ...(folders === undefined || (given.productWriteFolders === undefined && removed.length === 0) ? {} : { productWriteFolders: folders }) }
  const changed = changedLeaves(after, now)
  // Written whole: what the change leaves out of it is gone, back to what the level or worfy's own default says.
  const reset = Object.keys(after)
    .filter((key) => key !== 'actionTemplates' && isRecord(after[key]))
    .flatMap((key) => leaves(now[key as keyof typeof now], [key]).filter(({ path }) => at(after, path) === undefined))
  const shell = after.terminalShell === undefined ? now.terminalShell : undefined
  const rows = [
    ...settingRows(after, now),
    ...reset.map(({ path, value }) => row(settingLabel(path), path[1] === 'categories' ? 'as the level says' : 'the default', valueWords(value, path))),
    ...(shell === undefined ? [] : [row(settingLabel(['terminalShell']), 'the default: the change leaves it out', valueWords(shell))]),
  ]
  // Back: every setting that changes as it is now, and the shell always, since Save without it takes it away.
  const keys = [...new Set([...changed, ...reset].map(({ path }) => path[0] ?? ''))]
  const lost = keys.some((key) => now[key as keyof typeof now] === undefined && key !== 'defaultVendor' && key !== 'terminalShell')
  const back = { ...pick(now, ['actionTemplates', 'terminalShell', ...keys]), ...(keys.includes('defaultVendor') && now.defaultVendor === undefined ? { defaultVendor: null } : {}) }
  const returns = !lost && (await deps.valid('projects.settings.set', { id, settings: back }))
  return {
    title: `Project settings of ${name}`,
    rows,
    same: rows.length === 0,
    link: { kind: 'project', projectId: id },
    note: returns ? RETURNS : null,
    undo: returns ? async () => ({ channel: 'projects.settings.set', input: { id, settings: back }, still: await stillOf(deps, 'projects.settings.get', { id }, ['terminalShell', ...keys]), ...(keys.includes('actionTemplates') ? {} : { fresh: ['actionTemplates'] }) }) : null,
  }
}

// ── The changes with words of their own ──────────────────────────────────────────────────────────

const PRESENTERS: { [K in InvokeName]?: Presenter<K> } = {
  'schedules.create': async ({ fields }, deps) => {
    const project = await projectName(deps, fields.projectId)
    const next = await read(deps, 'schedules.nextRuns', { rule: fields.rule })
    if (next?.ok === false) throw new CallRefused(`schedules.create: ${next.error}`)
    return {
      title: `New schedule «${fields.name}»`,
      rows: [
        row('Project', project),
        row('Vendor', vendorLabel(fields.vendor)),
        row('Model', fields.model),
        ...(fields.modelAlias === null ? [] : [row(ALIAS, fields.modelAlias)]),
        row('When', describeRule(fields.rule)),
        row('Limits', limitsWords(fields.limits)),
        row('Prompt', fields.prompt),
      ],
      note: RETURNS,
      link: SCHEDULES,
      // The ready card has no place for an alias: with one the rows are shown.
      schedule: fields.modelAlias === null ? fields : null,
      undo: async (output) =>
        isRecord(output) && typeof output.id === 'string'
          ? { channel: 'schedules.delete', input: { id: output.id }, still: await listed(deps, 'schedules.list', undefined, 'schedules', output.id, ['name', 'projectId', 'vendor', 'model', 'prompt', 'rule', 'limits']) }
          : null,
    }
  },
  'schedules.update': ({ id, fields }, deps) => scheduleEdit(id, fields, deps),
  'schedules.accept': ({ id, fields }, deps) => scheduleAccept(id, fields, deps),
  'schedules.pause': async ({ id }, deps) => {
    const { name, rows } = await scheduleChange(deps, id, { action: 'pause' })
    return {
      title: `Pause the schedule «${name}»`,
      rows,
      link: SCHEDULES,
      note: RETURNS,
      same: (await scheduleOf(deps, id)).paused !== null,
      undo: async () => ({ channel: 'schedules.resume', input: { id }, still: await listed(deps, 'schedules.list', undefined, 'schedules', id, ['paused']) }),
    }
  },
  'schedules.resume': async ({ id }, deps) => {
    const { name, rows } = await scheduleChange(deps, id, { action: 'resume' })
    const { state, paused } = await scheduleOf(deps, id)
    return {
      title: `Resume the schedule «${name}»`,
      rows,
      link: SCHEDULES,
      note: state === 'Needs Accept' ? 'It still needs your Accept in Schedules before it runs.' : RETURNS,
      same: paused === null,
      undo: async () => ({ channel: 'schedules.pause', input: { id }, still: await listed(deps, 'schedules.list', undefined, 'schedules', id, ['paused']) }),
    }
  },
  'schedules.delete': async ({ id }, deps) => {
    const { name, rows } = await scheduleChange(deps, id, { action: 'delete' })
    return { title: `Delete the schedule «${name}»`, rows, link: SCHEDULES, note: STAYS_GONE }
  },
  'schedules.runNow': async ({ id }, deps) => {
    const schedule = await scheduleOf(deps, id)
    return {
      title: `Run the schedule «${schedule.name}» now`,
      rows: [row('Project', await projectName(deps, schedule.projectId)), row('Model', schedule.model), row('Prompt', schedule.prompt)],
      link: SCHEDULES,
      note: 'It starts a Session at once; the next runs stay as they are.',
    }
  },
  'schedules.removeWorktree': async ({ id, run }, deps) => ({
    title: `Remove a worktree of the schedule «${(await scheduleOf(deps, id)).name}»`,
    rows: [row('Run', run)],
    link: SCHEDULES,
    note: `The worktree goes with its uncommitted changes, and its branch when it has no commit. ${STAYS_GONE}`,
  }),

  'projects.settings.set': ({ id, settings }, deps) => projectSettings(id, settings, deps),
  'appSettings.set': async (patch, deps) => {
    const now = await read(deps, 'appSettings.get', undefined)
    if (now === null) throw new CallRefused('The settings could not be read.')
    // Off is kept beside the reports, and only the switch takes it away (src/main/insights/service.ts).
    if (patch.insights === true) throw new CallRefused('appSettings.set does not turn the daily reports on: the user does that with the switch in Settings -> Diagnostics.')
    const keys = Object.keys(patch).filter((key) => patch[key as keyof typeof patch] !== undefined)
    const rows = settingRows(patch, now)
    // A setting nobody had chosen cannot be put back to «not chosen»: no Undo then. Nor can the daily reports be turned on again.
    const back = patch.insights === undefined && changedLeaves(patch, now).every(({ before }) => before !== undefined) && (await deps.valid('appSettings.set', pick(now, keys)))
    return {
      title: 'Settings',
      rows,
      same: rows.length === 0,
      link: { kind: 'settings', section: null },
      note: back ? RETURNS : null,
      undo: back ? async () => ({ channel: 'appSettings.set', input: pick(now, keys), still: await stillOf(deps, 'appSettings.get', undefined, keys) }) : null,
    }
  },

  'autoApproval.set': async ({ projectId, mode }, deps) => {
    const project = await projectName(deps, projectId)
    // The mode the person chose: while worfy keeps it Off, that is not the one in force.
    const before = (await read(deps, 'autoApproval.read', { projectId }))?.saved
    const base = {
      title: `Auto-approval of ${project}: ${AUTO_APPROVAL_LABELS[mode]}`,
      rows: [row('Mode', AUTO_APPROVAL_LABELS[mode], before === undefined ? null : AUTO_APPROVAL_LABELS[before])],
      link: { kind: 'project', projectId } as const,
      same: before === mode,
      // Back to All only by the menu, which asks first.
      undo: before === undefined || before === 'all' ? null : async () => ({ channel: 'autoApproval.set', input: { projectId, mode: before }, still: await stillOf(deps, 'autoApproval.read', { projectId }, ['saved']) }),
    }
    if (mode !== 'all') return { ...base, note: [AUTO_APPROVAL_TITLES[mode], base.undo !== null ? RETURNS : before === 'all' ? 'Back to All only in the Modes menu of a Session, which asks first.' : null].filter((each) => each !== null).join(' ') }
    const back = `${APPROVE_ALL_STAYS}${base.undo === null ? '' : ' Undo brings back the mode only.'}`
    const list = [...APPROVE_ALL_ALLOWS]
    // The note goes once it is done, and Undo stands there then: beside it the card says it again.
    return { ...base, about: APPROVE_ALL_SAYS, list, note: `${approveAllCovers(deps.machine)} ${back}`, became: () => Promise.resolve({ title: base.title, list, note: back }) }
  },

  'layout.apply': async ({ projectId, op }, deps) => {
    const project = await projectName(deps, projectId)
    const nodes = await nodesOf(deps, projectId)
    const link = { kind: 'project', projectId } as const
    const ids = 'ids' in op ? op.ids : op.op === 'archive' ? op.nodes.map(({ id }) => id) : op.op === 'moveMany' ? op.moves.map(({ id }) => id) : 'id' in op ? [op.id] : []
    const gone = ids.filter((id) => !nodes.has(id))
    if (gone.length > 0) throw new CallRefused(`Not on the Canvas of ${project}: ${gone.join(', ')}. Read layout.get.`)
    const titles = (of: readonly string[]): string[] => of.map((id) => nodeTitle(nodes.get(id), id))
    const counted = (of: readonly string[]): string => (of.length === 1 ? `«${titles(of)[0]}»` : `${of.length} Sessions`)
    const archived = (id: string): boolean => nodes.get(id)?.archived != null
    const names = titles(ids)
    const count = counted(ids)
    if (op.op === 'archive') {
      const open = ids.filter((id) => !archived(id))
      if (open.length === 0) throw new CallRefused(`${counted(ids)} in ${project}: archived already.`)
      return {
        title: `Archive ${counted(open)} in ${project}`,
        list: titles(open),
        link,
        note: 'Archived Sessions leave the Canvas; nothing is deleted, and you can bring them back here or from the archive. One that runs, is kept or is pinned stays.',
        // The archive leaves what runs, is kept or is pinned, and says nothing of it.
        became: async () => {
          const after = await nodesOf(deps, projectId)
          const [taken, stayed] = [open.filter((id) => after.get(id)?.archived?.batch === op.batch), open.filter((id) => after.get(id)?.archived?.batch !== op.batch)]
          return { title: `Archive ${counted(taken)} in ${project}`, list: titles(taken), note: stayed.length === 0 ? null : `On the Canvas still, as it runs, is kept or is pinned: ${titles(stayed).join(', ')}.` }
        },
        // The batch of this card alone: what the person archived before stays there.
        undo: () => ({ channel: 'layout.restoreBatch', input: { projectId, batch: op.batch }, still: null }),
      }
    }
    if (op.op === 'restore') {
      const back = ids.filter(archived)
      if (back.length === 0) throw new CallRefused(`${count} in ${project}: not in the archive.`)
      return {
        title: `Bring back ${counted(back)} from the archive in ${project}`,
        list: titles(back),
        link,
        note: RETURNS,
        undo: () => ({
          channel: 'layout.apply',
          input: { projectId, op: { op: 'archive', batch: `undo-${Date.now()}`, nodes: back.map((id) => ({ id, rule: nodes.get(id)?.archived?.rule ?? 'idle', at: nodes.get(id)?.archived?.at })) } },
          still: null,
        }),
      }
    }
    if (op.op === 'remove') return { title: `Remove ${count} from the Canvas of ${project}`, list: names, link, note: STAYS_GONE }
    const { op: kind, ...fields } = op
    return { title: `Canvas of ${project}: ${pathWords([kind])}`, list: names, rows: leaves(fields).filter(({ path }) => path[0] !== 'id').map(({ path, value }) => row(pathWords(path), valueWords(value))), link }
  },
  'layout.restoreBatch': async ({ projectId, batch }, deps) => {
    const project = await projectName(deps, projectId)
    const nodes = [...(await nodesOf(deps, projectId)).values()].filter((node) => node.archived?.batch === batch)
    if (nodes.length === 0) throw new CallRefused(`Nothing of the batch ${batch} is in the archive of ${project}.`)
    return { title: `Bring back ${nodes.length === 1 ? 'a Session' : `${nodes.length} Sessions`} from the archive in ${project}`, list: nodes.map((node) => nodeTitle(node, node.id)), link: { kind: 'project', projectId } }
  },
  'trash.restore': async ({ projectId, label }, deps) => {
    const entry = (await read(deps, 'trash.list', { projectId }))?.entries.find((each) => each.label === label)
    if (entry === undefined) throw new CallRefused(`Nothing under ${label} in the trash of ${await projectName(deps, projectId)}: read trash.list.`)
    return { title: `Put «${entry.title ?? `${entry.kind} ${entry.nodeId.slice(0, 8)}`}» back on the Canvas of ${await projectName(deps, projectId)}`, link: { kind: 'project', projectId } }
  },
  'trash.put': async ({ projectId, nodeId }, deps) => ({
    title: `Move «${nodeTitle((await nodesOf(deps, projectId)).get(nodeId), nodeId)}» to the trash of ${await projectName(deps, projectId)}`,
    link: { kind: 'project', projectId },
    note: 'It can be put back from the trash.',
    undo: (output) => (isRecord(output) && typeof output.label === 'string' ? { channel: 'trash.restore', input: { projectId, label: output.label }, still: null } : null),
  }),

  'assistant.start': async ({ projectId, text }, deps) => ({
    title: `Start a Session in ${await projectName(deps, projectId)}`,
    rows: [row('Vendor', vendorLabel('claude')), row('Model', 'the one new Sessions of the Project get'), row('First message', text)],
    note: 'Its Vendor works on the text at once.',
    link: { kind: 'project', projectId },
  }),
  'sessions.new': async ({ projectId, vendor, kind }, deps) => ({
    title: `New ${kind === 'product' ? 'Product Session' : 'Session'} in ${await projectName(deps, projectId)}`,
    rows: [row('Vendor', vendor === undefined ? (kind === 'product' ? vendorLabel(PRODUCT_SESSION_VENDOR) : 'the default of the Project') : vendorLabel(vendor)), row('First message', 'none: it waits for one')],
    link: { kind: 'project', projectId },
  }),
  'sessions.close': async ({ nodeId }, deps) => {
    for (const { id: projectId, name } of (await read(deps, 'projects.list', undefined))?.projects ?? []) {
      const node = (await nodesOf(deps, projectId)).get(nodeId)
      if (node === undefined) continue
      return {
        title: `Close the Session «${nodeTitle(node, nodeId)}»`,
        rows: [row('Project', name)],
        link: { kind: 'session', projectId, nodeId },
        note: 'Its agent stops. The Session stays on the Canvas, and you can go on with it later.',
      }
    }
    throw new CallRefused(`No Project has a Session Node ${nodeId} on its Canvas: read layout.get.`)
  },
  'agent.permission': async ({ sessionId, requestId, decision }, deps) => {
    const { session, request } = await openRequest(deps, sessionId, requestId)
    if (request.type !== 'permission_request') throw new CallRefused(`The request ${requestId} is a question: agent.answerQuestion answers it.`)
    const option = request.options.find(({ id }) => id === decision)
    if (option === undefined) throw new CallRefused(`The request has no answer «${decision}». Its answers: ${request.options.map(({ id, label }) => `${id} (${label})`).join(', ')}.`)
    return {
      title: `Answer «${option.label}» to a request of the Session «${session.title}»`,
      rows: [
        ...session.rows,
        row('Tool', request.toolName),
        ...[request.title ?? request.subject].filter((text) => text.trim() !== '' && text !== request.toolName).map((text) => row('It asks', text)),
        ...generalRows(request.input ?? undefined),
        ...(request.description === null ? [] : [row('Its own words for it', request.description)]),
        ...(request.blockedPath === null ? [] : [row('Path', request.blockedPath)]),
        ...(request.reason === undefined ? [] : [row('Why it asks', request.reason)]),
        ...(request.parked === undefined ? [] : [row('Held for you by the rule', [request.parked.rule, ...request.parked.targets].join(', '))]),
        row('Your answer', option.label),
      ],
      link: session.link,
      note: 'Its agent goes on with this answer at once. This cannot be undone.',
    }
  },
  'agent.answerQuestion': async ({ sessionId, requestId, answers, asIs }, deps) => {
    const { session, request } = await openRequest(deps, sessionId, requestId)
    if (request.type !== 'question_request') throw new CallRefused(`The request ${requestId} asks for a permission: agent.permission answers it.`)
    if (answers !== null && answers.length !== request.questions.length) throw new CallRefused(`The Session asks ${request.questions.length} questions, and ${answers.length} are answered.`)
    return {
      title: answers === null ? `Decline the question of the Session «${session.title}»` : `Answer the question of the Session «${session.title}»`,
      rows: [...session.rows, ...request.questions.map(({ question }, index) => row(question, answers === null ? 'no answer' : [...(answers[index]?.selected ?? []), ...(answers[index]?.other == null ? [] : [answers[index].other])].join(', '))), ...(asIs === true ? [row('Masking', UNMASKED)] : [])],
      link: session.link,
      note: 'Its agent goes on with this answer at once.',
    }
  },
  'agent.send': async (input, deps) => {
    const session = await sessionOf(deps, input.sessionId)
    return {
      title: `Send a message to the Session «${session.title}»`,
      rows: [...session.rows, row('Message', input.text), ...(input.attachments.length === 0 ? [] : [row('Attached', input.attachments.map(({ name }) => name).join(', '))]), ...(await maskingRows(input.masking, session, deps))],
      link: session.link,
      // As agent.send reads it: with a file attached it is no command.
      note: sentNote(input.attachments.length === 0 ? parseChatCommand(input.text) : null),
    }
  },

  'agent.sideQuestion': async ({ sessionId, question, masking }, deps) => {
    const session = await sessionOf(deps, sessionId)
    return {
      title: `Ask the Session «${session.title}» a side question`,
      rows: [...session.rows, row('Question', question), ...(await maskingRows(masking, session, deps))],
      link: session.link,
      note: 'It is answered from the conversation of the Session and kept out of it.',
    }
  },
  // The person's answer to «Quitting worfy»: what is lost is read from the question itself.
  'quitGrace.answer': async ({ lose, seen }, deps) => {
    const view = await read(deps, 'quitGrace.state', undefined)
    if (view?.stage !== 'asking') throw new CallRefused('worfy asks nothing about a quit now.')
    if (!lose) return { title: 'Keep worfy open', note: 'The quit or the restart is called off.' }
    // Any other list would be a yes to a Canvas that is not named here, now or a moment later.
    const listed = view.canvases.map(({ projectId }) => projectId)
    if (!sameValue([...listed].sort(), [...seen].sort())) throw new CallRefused(`quitGrace.answer: seen must name the Projects of the question: ${listed.join(', ') || 'none'}. Read quitGrace.state.`)
    return {
      title: { quit: 'Quit worfy all the same', restart: 'Restart worfy all the same', rollback: 'Roll back the Update all the same' }[view.action],
      list: view.canvases.map(({ name, reason }) => `${name}: ${reason}`),
      note: [...(view.canvases.length === 0 ? [] : ['What is not saved of these Canvases is lost.']), ...(view.chat === true ? ['The answer this chat is writing is cut off.'] : []), STAYS_GONE].join(' '),
    }
  },

  'habits.add': async ({ projectId, text, scope, enabled }, deps) => ({
    title: 'New Habit',
    rows: [row('Text', text), row('For', scope === 'project' ? await projectName(deps, projectId) : 'every Project'), ...(enabled === false ? [row('Enabled', valueWords(false))] : [])],
    note: RETURNS,
    undo: async (output) =>
      isRecord(output) && isRecord(output.habit) && typeof output.habit.id === 'string'
        ? { channel: 'habits.remove', input: { projectId, id: output.habit.id }, still: await listed(deps, 'habits.list', { projectId }, 'habits', output.habit.id, ['text', 'scope', 'enabled']) }
        : null,
  }),
  'habits.update': async ({ projectId, id, ...change }, deps) => {
    const habit = await habitOf(deps, projectId, id)
    const keys = (['text', 'enabled', 'scope'] as const).filter((key) => change[key] !== undefined)
    return {
      title: 'Change a Habit',
      rows: [...(keys.includes('text') ? [] : [row('Habit', habit.text)]), ...settingRows(pick(change, keys), habit)],
      same: keys.every((key) => sameValue(change[key], habit[key])),
      note: RETURNS,
      undo: async () => ({ channel: 'habits.update', input: { projectId, id, ...pick(habit, keys) }, still: await listed(deps, 'habits.list', { projectId }, 'habits', id, keys) }),
    }
  },
  'habits.remove': async ({ projectId, id }, deps) => {
    const { text, scope, enabled } = await habitOf(deps, projectId, id)
    return {
      title: 'Remove a Habit',
      list: [text],
      note: 'Undo adds it again.',
      undo: () => ({ channel: 'habits.add', input: { projectId, text, scope, enabled, source: 'typed' }, still: null }),
    }
  },
  // An id of a site says nothing to a person, and here it decides whose Jira is read.
  'jira.chooseSite': async ({ projectId, integrationId, siteId }, deps) => {
    const place = (await read(deps, 'jira.sites', { projectId }))?.places.find((each) => each.integrationId === integrationId)
    const site = place?.sites.find((each) => each.id === siteId)
    if (place === undefined || site === undefined) throw new CallRefused('No Integration of the Project reaches that Jira site now: jira.sites names those it does.')
    const now = (await read(deps, 'jira.list', { projectId }))?.site
    return {
      title: `The Jira site of ${await projectName(deps, projectId)}`,
      rows: [row('Site', site.name, now?.name ?? null), row('Integration', place.label)],
      same: now?.id === siteId && now.integrationId === integrationId,
      link: { kind: 'project', projectId },
    }
  },
  'assistant.jiraSite': async ({ siteId, on }, deps) => {
    const site = (await read(deps, 'assistant.settings', undefined))?.jira?.sites.find((each) => each.id === siteId)
    if (site === undefined) throw new CallRefused('worfy knows no such Jira site of the connectors.')
    return {
      title: on ? `Check the Jira site ${site.name}` : `Do not check the Jira site ${site.name}`,
      rows: [row('Checked', valueWords(on), valueWords(site.on))],
      same: site.on === on,
      note: RETURNS,
      undo: () => ({ channel: 'assistant.jiraSite', input: { siteId, on: site.on }, still: null }),
    }
  },
  'projects.pause': async ({ id, paused }, deps) => {
    const project = (await read(deps, 'projects.list', undefined))?.projects.find((each) => each.id === id)
    const name = await projectName(deps, id)
    const now = project?.paused === true
    return {
      title: paused ? `Pause the Project ${name}` : `Resume the Project ${name}`,
      rows: [row('Paused', valueWords(paused), valueWords(now))],
      same: now === paused,
      link: { kind: 'project', projectId: id },
      note: RETURNS,
      undo: async () => ({ channel: 'projects.pause', input: { id, paused: now }, still: await listed(deps, 'projects.list', undefined, 'projects', id, ['paused']) }),
    }
  },
  'projects.remove': async ({ id }, deps) => ({
    title: `Remove the Project ${await projectName(deps, id)} from the list`,
    note: `Its repository and its files stay on the disk; you can add it again.`,
  }),
  'projects.removeProject': async ({ id, confirmed }, deps) => ({
    title: `Remove the Project ${await projectName(deps, id)} from worfy and its Harness`,
    rows: [row('Profile', confirmed.profile), ...(confirmed.folderMissing ? [row('Its folder', 'is not there')] : [])],
    list: confirmed.paths,
    note: `Its Profile and its place in the Harness go; the repository, its files and the Tickets stay. ${STAYS_GONE}`,
  }),
}

/** Who gets a message: the agent of the Session, or Autopilot, whose command it is. */
function sentNote(command: ChatCommand | null): string {
  const agent = 'Its agent gets the message as yours.'
  const starts = 'this command starts Autopilot, as its button does, and does not reach the agent.'
  if (command === null) return agent
  if (command.kind === 'invalid') return `A command of Autopilot worfy will refuse: ${command.message}. It does not reach the agent.`
  return command.kind === 'epic' && command.bare ? `With an Epic ${command.epic} in the Project ${starts} Without one its agent gets the message as yours.` : `T${starts.slice(1)}`
}

const UNMASKED = 'goes as it is, unmasked'

/** The categories a Masking hides; none while it only detects. */
const hides = ({ level, categories, mode }: ProjectMasking): ReadonlySet<MaskingCategory> => (mode === 'detect' ? new Set<MaskingCategory>() : enabledCategories(level, categories))

/** A Masking on one line: its level, with the categories turned on or off over it. */
const maskingWords = (masking: ProjectMasking): string =>
  masking.mode === 'detect' ? 'Detect only' : hides(masking).size === 0 ? 'Off' : [valueWords(masking.level, ['masking', 'level']), ...Object.entries(masking.categories ?? {}).map(([category, on]) => `${pathWords([category]).toLowerCase()}: ${valueWords(on)}`)].join(', ')

/** The Masking choices of one message, beside the Masking of its Project: what of it goes to the model as it is. */
async function maskingRows(masking: Parsed<'agent.send'>['masking'], session: SessionNamed, deps: PresentDeps): Promise<CardRow[]> {
  if (masking === undefined) return []
  const { override, reveal } = masking
  const projectId = session.link?.kind === 'session' ? session.link.projectId : null
  const settings = projectId === null || override === undefined ? null : await read(deps, 'projects.settings.get', { id: projectId })
  const before = settings === null ? null : `${maskingWords(projectMasking(settings))}, in the Project`
  const after = override === undefined ? null : hides(override).size === 0 ? `the whole message ${UNMASKED}` : `${maskingWords(override)}, for this message alone`
  return [...(after === null ? [] : [row('Masking', after, before)]), ...(reveal.length === 0 ? [] : [row('Masking of these values', `${reveal.join(', ')}: ${UNMASKED}`)])]
}

/** What a function without a card of its own should say beside its fields: what is lost by them, and what they allow; null when nothing. */
const WORDS: Readonly<Record<string, (input: Record<string, unknown>, deps: PresentDeps) => Promise<string | null> | string | null>> = {
  'agent.configure': async ({ sessionId, change }, deps) => {
    const mode = isRecord(change) ? change.permissionMode : undefined
    if (typeof mode !== 'string') return null
    const presets = (await read(deps, 'agent.capabilities', { sessionId: String(sessionId) }))?.permissionPresets ?? CLAUDE_CAPABILITIES.permissionPresets
    const found = presets.find(({ id }) => id === mode)
    return found === undefined ? null : `${found.label}: ${found.description}`
  },
  'integrations.setAutopilot': ({ autopilot }) => (autopilot === true ? INTEGRATION_AUTOPILOT_HINT : null),
  'integrations.setTools': ({ tools }) => (tools === 'all' ? 'All: the Sessions of the Project get every tool of this Integration, those that change something there too.' : null),
  'link.setAccess': ({ projectsAccess }) => (projectsAccess === true ? `${ACCESS_LABEL}: each by the access it has in Settings.` : `${ACCESS_HINT}.`),
  'link.setMachineAccess': ({ access }) => {
    const level = accessLevelSchema.safeParse(access).data
    if (level === undefined) return null
    const allows = `${ACCESS_LEVEL_LABELS[level]}: ${ACCESS_LEVEL_HINTS[level]}.`
    return level === 'off' ? allows : `${allows} It applies only while «${ACCESS_LABEL}» is on in Settings → Machines.`
  },
  'product.layout': ({ clearPlaces }) => (clearPlaces === true ? `The places of all the nodes of this mind map are dropped. ${STAYS_GONE}` : null),
  'prReview.submit': ({ removed }) => (Array.isArray(removed) && removed.length > 0 ? 'The comments under «Removed» are not sent, and go from your draft with it.' : null),
  'stories.make': ({ rebuild }) => (rebuild === true ? `The story kept before is replaced by the new one. ${STAYS_GONE}` : null),
}

async function habitOf(deps: PresentDeps, projectId: string, id: string): Promise<InvokeOutput<'habits.list'>['habits'][number]> {
  await projectName(deps, projectId)
  const habit = (await read(deps, 'habits.list', { projectId }))?.habits.find((each) => each.id === id)
  if (habit === undefined) throw new CallRefused(`No Habit with id ${id} in this Project: read habits.list.`)
  return habit
}

const omit = (value: object, keys: readonly string[]): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))

interface SessionNamed {
  title: string
  project: string | null
  link: Reading['link']
  /** Its Project, as a row of the card. */
  rows: CardRow[]
}

/** The Session `sessionId`, as the Canvas of its Project names it: a live one, else the Node that shows it. */
async function sessionOf(deps: PresentDeps, sessionId: string): Promise<SessionNamed> {
  for (const { id: projectId, name } of (await read(deps, 'projects.list', undefined))?.projects ?? []) {
    const view = (await read(deps, 'sessions.views', { projectId }))?.views.find((each) => each.sessionId === sessionId || each.sdkSessionId === sessionId)
    const nodes = await nodesOf(deps, projectId)
    const nodeId = view?.nodeId ?? [...nodes.values()].find((node) => node.kind === 'session' && node.data.sessionId === sessionId)?.id
    if (nodeId !== undefined) return { title: nodeTitle(nodes.get(nodeId), nodeId), project: name, link: { kind: 'session', projectId, nodeId }, rows: [row('Project', name)] }
  }
  return { title: sessionId, project: null, link: null, rows: [] }
}

/** An open request of a Session, with the words it was asked in: nobody answers one they cannot read. */
async function openRequest(deps: PresentDeps, sessionId: string, requestId: string): Promise<{ session: SessionNamed; request: InvokeOutput<'agent.requests'>['requests'][number] }> {
  const open = await read(deps, 'agent.requests', { sessionId })
  const session = await sessionOf(deps, sessionId)
  if (open === null) throw new CallRefused(`The open requests of the Session «${session.title}» could not be read, so nobody can say what would be answered.`)
  const request = open.requests.find((each) => each.requestId === requestId)
  if (request === undefined) throw new CallRefused(`The Session «${session.title}» has no open request ${requestId}. ${open.requests.length === 0 ? 'It asks nothing now.' : `Open: ${open.requests.map((each) => each.requestId).join(', ')}.`}`)
  return { session, request }
}

/** The fields `keys` of `value`, null for one it has not: a field that is gone differs from one that was there. */
const held = (value: unknown, keys: readonly string[]): string => JSON.stringify(Object.fromEntries(keys.map((key) => [key, (isRecord(value) ? value[key] : undefined) ?? null])))

const inList = (answer: unknown, { list, id }: { list: string; id: string }): unknown => {
  const items = isRecord(answer) ? answer[list] : undefined
  return Array.isArray(items) ? (items as unknown[]).find((each) => isRecord(each) && each.id === id) : undefined
}

/** What a function answers now of the fields `keys`, to know later whether somebody changed them since. */
const stillOf = async (deps: PresentDeps, channel: string, input: unknown, keys: readonly string[]): Promise<Still> => ({ channel, input, value: held(await deps.read(channel, input), keys) })

/** The same of the one with this id in the list `list` of the answer. */
const listed = async (deps: PresentDeps, channel: string, input: unknown, list: string, id: string, keys: readonly string[]): Promise<Still> => ({
  channel,
  input,
  of: { list, id },
  value: held(inList(await deps.read(channel, input), { list, id }), keys),
})

/** The input of `undo` with its `fresh` fields as they are now. Throws when they cannot be read: the Undo would write over them. */
export async function freshened({ input, still, fresh = [] }: UndoCall, read: PresentDeps['read']): Promise<unknown> {
  if (fresh.length === 0 || still === null) return input
  const now = await read(still.channel, still.input)
  if (!isRecord(input) || !isRecord(now) || !fresh.every((key) => now[key] !== undefined)) throw new Error('What it was changed to since could not be read: nothing was undone')
  return { ...input, settings: { ...(input.settings as object), ...pick(now, fresh) } }
}

/** Whether what `undo` puts back is still as Accept left it. */
export async function stillSo({ still }: UndoCall, read: PresentDeps['read']): Promise<boolean> {
  if (still === null) return true
  const answer = await read(still.channel, still.input)
  const now = still.of === undefined ? answer : inList(answer, still.of)
  return isRecord(now) && held(now, Object.keys(JSON.parse(still.value) as object)) === still.value
}

// ── The general card ─────────────────────────────────────────────────────────────────────────────

/** The bytes of an image or a file, in base64: nobody reads them on a card. */
const BYTES = /^[A-Za-z\d+/=]{2000,}$/u

const generalRows = (input: unknown): CardRow[] =>
  input === undefined ? [] : leaves(input).map(({ path, value }) => row(path.length === 0 ? 'Input' : pathWords(path), typeof value === 'string' && BYTES.test(value) ? `${value.length} characters of a file` : valueWords(value)))

/** What an `id` of a function stands for, by the beginning of its name: the word for it, and its name now. */
const IDS: readonly { under: string; label: string; name(id: string, projectId: string | null, deps: PresentDeps): Promise<string | undefined> }[] = [
  {
    under: 'integrations.',
    label: 'Integration',
    name: async (id, projectId, deps) => (projectId === null ? await read(deps, 'integrations.machine', undefined) : await read(deps, 'integrations.list', { projectId }))?.items.find(({ integration }) => integration.id === id)?.integration.label,
  },
  { under: 'browser.profiles.', label: 'Browser profile', name: async (id, projectId, deps) => (await read(deps, 'browser.profiles.list', { projectId: projectId ?? '' }))?.profiles.find((each) => each.id === id)?.name },
  { under: 'prSearch.', label: 'Search', name: async (id, projectId, deps) => (await read(deps, 'prSearch.saved', { projectId: projectId ?? '' }))?.searches.find((each) => each.id === id)?.name },
  { under: 'link.', label: 'Machine', name: async (id, _projectId, deps) => (await read(deps, 'link.state', undefined))?.linked.find((each) => each.id === id)?.name },
  {
    under: 'jira.',
    label: 'Jira epic',
    name: async (id, projectId, deps) => {
      const found = (await read(deps, 'jira.list', { projectId: projectId ?? '' }))?.inWork.find((each) => each.id === id)
      return found === undefined ? undefined : `${found.key} ${found.title}`
    },
  },
]

/** The label of a Vendor account, as Settings → Vendors names it. */
async function accountName(deps: PresentDeps, id: string): Promise<string> {
  for (const { vendor, accounts } of (await read(deps, 'projects.accounts.choices', undefined))?.vendors ?? []) {
    const found = accounts.find((each) => each.id === id)
    if (found !== undefined) return `${vendorLabel(vendor)}: ${found.label ?? 'the first account'}`
  }
  return id
}

/** The rows of the ids of `input`, each by its name, and the fields they stand for. */
async function namedIds(channel: string, input: unknown, projectId: string | null, deps: PresentDeps): Promise<{ rows: CardRow[]; keys: string[] }> {
  const rows: CardRow[] = []
  const keys: string[] = []
  const add = (key: string, label: string, name: string): void => {
    rows.push(row(label, name))
    keys.push(key)
  }
  const { id, nodeId, sessionId, accountId } = pick(input, ['id', 'nodeId', 'sessionId', 'accountId'])
  const known = IDS.find(({ under }) => channel.startsWith(under))
  if (known !== undefined && typeof id === 'string') add('id', known.label, (await known.name(id, projectId, deps)) ?? id)
  if (typeof nodeId === 'string') add('nodeId', 'On the Canvas', projectId === null ? nodeId : nodeTitle((await nodesOf(deps, projectId)).get(nodeId), nodeId))
  if (typeof sessionId === 'string') add('sessionId', 'Session', (await sessionOf(deps, sessionId)).title)
  if (typeof accountId === 'string') add('accountId', 'Account', await accountName(deps, accountId))
  if (channel === 'agent.queueRemove' && typeof id === 'string' && typeof sessionId === 'string') add('id', 'Message', (await read(deps, 'agent.controls', { sessionId }))?.queue.items.find((each) => each.id === id)?.text ?? id)
  return { rows, keys }
}

const READS_BESIDE = ['get', 'read', 'state'] as const

/** The function that reads what `channel` writes: `x.get`, `x.read` or `x.state` beside `x.set` or `x.write`. */
function readerOf(channel: string, has: PresentDeps['has']): string | null {
  const [, base] = /^(.+)\.(?:set|write)$/u.exec(channel) ?? []
  if (base === undefined) return null
  return READS_BESIDE.map((each) => `${base}.${each}`).find(has) ?? null
}

/** The words of a name: `browser.profiles.create` is «Browser profiles: create». */
function nameWords(channel: string): string {
  const parts = channel.split('.')
  const words = (part: string): string => pathWords([part])
  const last = parts.at(-1) ?? ''
  return `${[words(parts[0] ?? ''), ...parts.slice(1, -1).map((part) => words(part).toLowerCase())].join(' ')}: ${words(last).toLowerCase()}`
}

async function general(channel: InvokeChannel, input: unknown, deps: PresentDeps): Promise<Partial<Presented> & { title: string }> {
  const about = await deps.about(channel.name)
  // The Project a function is about: by `projectId`, or by `id` on a `projects.*` function.
  const projectKey = isRecord(input) && typeof input.projectId === 'string' ? 'projectId' : isRecord(input) && channel.name.startsWith('projects.') && typeof input.id === 'string' ? 'id' : null
  const projectId = projectKey === null ? null : (at(input, [projectKey]) as string)
  const project = projectId === null ? null : await projectName(deps, projectId)
  const base = { title: nameWords(channel.name), about: about === '' ? null : firstSentence(about), link: projectId === null ? null : ({ kind: 'project', projectId } as const), note: isRecord(input) && Object.hasOwn(WORDS, channel.name) ? ((await WORDS[channel.name]?.(input, deps)) ?? null) : null }
  const reader = readerOf(channel.name, deps.has)
  const target = isRecord(input) ? pick(input, ['projectId', 'id', 'root', 'machine']) : {}
  const now = reader === null ? null : await deps.read(reader, Object.keys(target).length === 0 ? undefined : target)
  const ids = await namedIds(channel.name, input, projectId, deps)
  // A yes only the person gives stands in the input as «no» where the function wants the field: nothing to show.
  const changed = isRecord(input) ? omit(input, [...Object.keys(target), ...ids.keys, ...Object.keys(YES_FIELDS[channel.name] ?? {})]) : input
  const named = [
    ...(project === null ? [] : [row('Project', project)]),
    ...ids.rows,
    ...generalRows(omit(target, [...ids.keys, ...(projectKey === null ? [] : [projectKey])])),
  ]
  const keys = isRecord(changed) ? Object.keys(changed) : []
  if (reader === null || !isRecord(now) || keys.length === 0 || !keys.every((key) => key in now)) return { ...base, rows: [...named, ...generalRows(changed)] }
  const rows = settingRows(changed, now)
  const before = { ...pick(input, ids.keys), ...target, ...pick(now, keys) }
  if (changedLeaves(changed, now).some((each) => each.before === undefined) || !(await deps.valid(channel.name, before))) return { ...base, rows: [...named, ...rows], same: rows.length === 0 }
  return {
    ...base,
    rows: [...named, ...rows],
    same: rows.length === 0,
    note: base.note === null ? RETURNS : `${base.note} ${RETURNS}`,
    undo: async () => ({ channel: channel.name, input: before, still: await stillOf(deps, reader, Object.keys(target).length === 0 ? undefined : target, keys) }),
  }
}

/**
 * Refuses a change that ends the shell of a Terminal while a command runs in it, or may run (worfy-polish ticket 562): the
 * command is the person's, and only they may end it. Asked again at Accept.
 */
async function refuseBusyTerminal(channel: string, input: unknown, deps: PresentDeps): Promise<void> {
  if (!isRecord(input) || typeof input.projectId !== 'string') return
  const { projectId, op } = input
  const nodeId = channel === 'layout.apply' ? (isRecord(op) && op.op === 'remove' ? op.id : undefined) : channel === 'trash.put' || channel === 'terminal.close' ? input.nodeId : undefined
  if (typeof nodeId !== 'string' || (await nodesOf(deps, projectId)).get(nodeId)?.kind !== TERMINAL_NODE_KIND) return
  const running = await read(deps, 'terminal.running', { projectId, nodeId })
  if (running?.state === 'idle') return
  const what = running === null || running.state === 'unknown' ? 'A command may be running' : 'A command runs'
  throw new CallRefused(`${what} in Terminal ${nodeId.slice(0, 8)} of ${await projectName(deps, projectId)}, and closing it would end it. Only the user closes such a Terminal: tell them.`)
}

/** Presented.projects: of a Schedule, which its input names by its own id, the Project it is in, then the one it moves to. */
async function projectsOf(channel: string, input: unknown, link: Reading['link'], deps: PresentDeps): Promise<string[]> {
  if (link !== null && 'projectId' in link) return [link.projectId]
  if (!isRecord(input)) return []
  if (!channel.startsWith('schedules.')) return typeof input.projectId === 'string' ? [input.projectId] : []
  const now = typeof input.id === 'string' ? (await read(deps, 'schedules.list', undefined))?.schedules.find(({ id }) => id === input.id)?.projectId : undefined
  return [now, isRecord(input.fields) ? input.fields.projectId : undefined].filter((id) => typeof id === 'string')
}

/** What the card says of a call of `channel` with `input`, as the handler will read it. Throws CallRefused, in words for the model. */
export async function present(channel: InvokeChannel, input: unknown, deps: PresentDeps): Promise<Presented> {
  await refuseBusyTerminal(channel.name, input, deps)
  const own = PRESENTERS[channel.name as InvokeName] as ((input: unknown, deps: PresentDeps) => Promise<Partial<Presented> & { title: string }>) | undefined
  const found = own === undefined ? await general(channel, input, deps) : await own(input, deps)
  return { about: null, rows: [], list: [], note: null, link: null, schedule: null, undo: null, became: null, same: false, projects: await projectsOf(channel.name, input, found.link ?? null, deps), ...found }
}

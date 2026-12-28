// What a card says of a change (worfy-polish ticket 557, point 6): main reads the input that will run and the state now,
// and says it in the words of the window. The model has no part in it: no text of its own reaches the card but what stands
// in the input, which is what will run.
//
// Words of its own have the changes people ask for most: a Schedule, a setting, the archive, a new Session, a message to
// one, a Habit, the trash, a Project. Any other function gets the general card: the words of its name, the first sentence
// of its comment, and each field of its input — with the value now beside it, when a function named like it reads that
// (`x.set` with `x.get`, `x.read` or `x.state`).
import type { z } from 'zod'
import { limitsWords, scheduleChangeRows, type ScheduleChangeProposal } from '../../../shared/assistant/schedule-proposal'
import type { CardRow, Reading } from '../../../shared/assistant/change-cards'
import { pathWords, settingLabel, valueWords } from '../../../shared/assistant/change-labels'
import type { InvokeChannel, InvokeInput, InvokeName, InvokeOutput, IpcContract } from '../../../shared/ipc/channels'
import type { LayoutNode } from '../../../shared/layout/types'
import { describeRule } from '../../../shared/schedules/recurrence'
import type { ScheduleFields } from '../../../shared/schedules/schedule'
import { vendorLabel } from '../../../shared/vendors/vendor'
import { CallRefused } from './calls'
import { firstSentence } from './catalog'

/** A function that takes a change back, and how to tell that nobody changed the same since. */
export interface UndoCall {
  channel: string
  input: unknown
  /** The function that reads what the change wrote, and what it answered of it right after Accept; null when the undo checks for itself. */
  still: { channel: string; input: unknown; value: string } | null
}

export interface Presented extends Reading {
  /** How to take it back, asked once it ran, with its answer; null when there is no function for it. */
  undo: ((output: unknown) => Promise<UndoCall | null> | UndoCall | null) | null
  /** Nothing would change: every value is already so. */
  same: boolean
}

export interface PresentDeps {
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

/** Save and Accept of a Schedule: Undo writes the fields back, and says that another text then needs a new Accept. */
async function scheduleEdit(id: string, fields: Partial<ScheduleFields>, deps: PresentDeps): Promise<Partial<Presented> & { title: string }> {
  const before = await scheduleOf(deps, id)
  const { name, rows } = await scheduleChange(deps, id, { action: 'edit', fields })
  const back = Object.fromEntries(Object.keys(fields).map((key) => [key, fieldsOf(before)[key as keyof ScheduleFields]]))
  return {
    title: `Change the schedule «${name}»`,
    rows,
    link: SCHEDULES,
    note: RETURNS,
    same: rows.length === 0 && before.state !== 'Needs Accept',
    undo: async () => ({
      channel: 'schedules.update',
      input: { id, fields: back },
      still: { channel: 'schedules.list', input: undefined, value: JSON.stringify(pick(fieldsOf(await scheduleOf(deps, id)), Object.keys(fields))) },
    }),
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

/** The rows of `after` over `now`: the leaves that differ, named as the window names them. */
function settingRows(after: unknown, now: unknown): CardRow[] {
  return leaves(after).flatMap(({ path, value }) => {
    const before = at(now, path)
    return sameValue(before, value) ? [] : [row(settingLabel(path), valueWords(value, path), valueWords(before, path))]
  })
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
        row('When', describeRule(fields.rule)),
        row('Limits', limitsWords(fields.limits)),
        row('Prompt', fields.prompt),
      ],
      note: RETURNS,
      link: SCHEDULES,
      schedule: { ...fields, modelAlias: fields.modelAlias ?? null },
      undo: (output) => (isRecord(output) && typeof output.id === 'string' ? { channel: 'schedules.delete', input: { id: output.id }, still: null } : null),
    }
  },
  'schedules.update': ({ id, fields }, deps) => scheduleEdit(id, fields, deps),
  'schedules.accept': ({ id, fields }, deps) => scheduleEdit(id, fields, deps),
  'schedules.pause': async ({ id }, deps) => {
    const { name, rows } = await scheduleChange(deps, id, { action: 'pause' })
    return { title: `Pause the schedule «${name}»`, rows, link: SCHEDULES, note: RETURNS, undo: () => ({ channel: 'schedules.resume', input: { id }, still: null }) }
  },
  'schedules.resume': async ({ id }, deps) => {
    const { name, rows } = await scheduleChange(deps, id, { action: 'resume' })
    return { title: `Resume the schedule «${name}»`, rows, link: SCHEDULES, note: RETURNS, undo: () => ({ channel: 'schedules.pause', input: { id }, still: null }) }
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

  'projects.settings.set': async ({ id, settings }, deps) => {
    const name = await projectName(deps, id)
    const now = await read(deps, 'projects.settings.get', { id })
    if (now === null) throw new CallRefused(`The settings of ${name} could not be read.`)
    const rows = settingRows(settings, now)
    // Masking is written whole: a category the change leaves out goes back to what the level says.
    if (settings.masking !== undefined) {
      const left = Object.entries(now.masking?.categories ?? {}).filter(([category]) => at(settings, ['masking', 'categories', category]) === undefined)
      rows.push(...left.map(([category, on]) => row(settingLabel(['masking', 'categories', category]), 'as the level says', valueWords(on))))
    }
    const keys = Object.keys(settings).filter((key) => settings[key as keyof typeof settings] !== undefined)
    // A setting nobody had chosen cannot be put back to «not chosen» by Save: no Undo then.
    const back = keys.every((key) => key in now) && (await deps.valid('projects.settings.set', { id, settings: pick(now, keys) }))
    return {
      title: `Project settings of ${name}`,
      rows,
      same: rows.length === 0,
      link: { kind: 'project', projectId: id },
      note: back ? RETURNS : null,
      undo: back ? async () => ({ channel: 'projects.settings.set', input: { id, settings: pick(now, keys) }, still: await stillOf(deps, 'projects.settings.get', { id }, keys) }) : null,
    }
  },
  'appSettings.set': async (patch, deps) => {
    const now = await read(deps, 'appSettings.get', undefined)
    if (now === null) throw new CallRefused('The settings could not be read.')
    const keys = Object.keys(patch).filter((key) => patch[key as keyof typeof patch] !== undefined)
    const rows = settingRows(patch, now)
    const back = keys.every((key) => key in now) && (await deps.valid('appSettings.set', pick(now, keys)))
    return {
      title: 'Settings',
      rows,
      same: rows.length === 0,
      link: { kind: 'settings', section: null },
      note: back ? RETURNS : null,
      undo: back ? async () => ({ channel: 'appSettings.set', input: pick(now, keys), still: await stillOf(deps, 'appSettings.get', undefined, keys) }) : null,
    }
  },

  'layout.apply': async ({ projectId, op }, deps) => {
    const project = await projectName(deps, projectId)
    const nodes = await nodesOf(deps, projectId)
    const link = { kind: 'project', projectId } as const
    const ids = 'ids' in op ? op.ids : op.op === 'archive' ? op.nodes.map(({ id }) => id) : op.op === 'moveMany' ? op.moves.map(({ id }) => id) : 'id' in op ? [op.id] : []
    const gone = ids.filter((id) => !nodes.has(id))
    if (gone.length > 0) throw new CallRefused(`Not on the Canvas of ${project}: ${gone.join(', ')}. Read layout.get.`)
    const names = ids.map((id) => nodeTitle(nodes.get(id), id))
    const count = names.length === 1 ? `«${names[0]}»` : `${names.length} Sessions`
    if (op.op === 'archive')
      return {
        title: `Archive ${count} in ${project}`,
        list: names,
        link,
        note: 'Archived Sessions leave the Canvas; nothing is deleted, and you can bring them back here or from the archive. One that runs, is kept or is pinned stays.',
        undo: async () => {
          const after = await nodesOf(deps, projectId)
          const taken = ids.filter((id) => after.get(id)?.archived != null)
          return taken.length === 0 ? null : { channel: 'layout.apply', input: { projectId, op: { op: 'restore', ids: taken } }, still: null }
        },
      }
    if (op.op === 'restore')
      return {
        title: `Bring back ${count} from the archive in ${project}`,
        list: names,
        link,
        note: RETURNS,
        undo: () => ({ channel: 'layout.apply', input: { projectId, op: { op: 'archive', batch: `undo-${Date.now()}`, nodes: ids.map((id) => ({ id, rule: nodes.get(id)?.archived?.rule ?? 'idle' })) } }, still: null }),
      }
    if (op.op === 'remove') return { title: `Remove ${count} from the Canvas of ${project}`, list: names, link, note: STAYS_GONE }
    const { op: kind, ...fields } = op
    return { title: `Canvas of ${project}: ${pathWords([kind])}`, list: names, rows: leaves(fields).filter(({ path }) => path[0] !== 'id').map(({ path, value }) => row(pathWords(path), valueWords(value))), link }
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
  'sessions.new': async ({ projectId, vendor }, deps) => ({
    title: `New Session in ${await projectName(deps, projectId)}`,
    rows: [row('Vendor', vendor === undefined ? 'the default of the Project' : vendorLabel(vendor)), row('First message', 'none: it waits for one')],
    link: { kind: 'project', projectId },
  }),
  'agent.send': async (input, deps) => {
    const session = await liveSession(deps, input.sessionId)
    return {
      title: `Send a message to the Session «${session.title}»`,
      rows: [...(session.project === null ? [] : [row('Project', session.project)]), row('Message', input.text), ...generalRows(omit(input, input.attachments.length === 0 ? ['sessionId', 'text', 'attachments'] : ['sessionId', 'text']))],
      link: session.link,
      note: 'Its agent gets the message as yours.',
    }
  },

  'habits.add': async ({ projectId, text, scope }, deps) => ({
    title: 'New Habit',
    rows: [row('Text', text), row('For', scope === 'project' ? await projectName(deps, projectId) : 'every Project')],
    note: RETURNS,
    undo: (output) => (isRecord(output) && isRecord(output.habit) ? { channel: 'habits.remove', input: { projectId, id: output.habit.id }, still: null } : null),
  }),
  'habits.update': async ({ projectId, id, ...change }, deps) => {
    const habit = await habitOf(deps, projectId, id)
    const keys = (['text', 'enabled', 'scope'] as const).filter((key) => change[key] !== undefined)
    return {
      title: 'Change a Habit',
      rows: [...(keys.includes('text') ? [] : [row('Habit', habit.text)]), ...settingRows(pick(change, keys), habit)],
      same: keys.every((key) => sameValue(change[key], habit[key])),
      note: RETURNS,
      undo: () => ({ channel: 'habits.update', input: { projectId, id, ...pick(habit, keys) }, still: null }),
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
      undo: () => ({ channel: 'projects.pause', input: { id, paused: now }, still: null }),
    }
  },
  'projects.remove': async ({ id }, deps) => ({
    title: `Remove the Project ${await projectName(deps, id)} from the list`,
    note: 'Its repository and its files stay on the disk; you can add it again.',
  }),
}

async function habitOf(deps: PresentDeps, projectId: string, id: string): Promise<InvokeOutput<'habits.list'>['habits'][number]> {
  await projectName(deps, projectId)
  const habit = (await read(deps, 'habits.list', { projectId }))?.habits.find((each) => each.id === id)
  if (habit === undefined) throw new CallRefused(`No Habit with id ${id} in this Project: read habits.list.`)
  return habit
}

const omit = (value: object, keys: readonly string[]): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))

/** The live Session `sessionId`, as the Canvas of its Project names it. */
async function liveSession(deps: PresentDeps, sessionId: string): Promise<{ title: string; project: string | null; link: Reading['link'] }> {
  for (const { id: projectId, name } of (await read(deps, 'projects.list', undefined))?.projects ?? []) {
    const view = (await read(deps, 'sessions.views', { projectId }))?.views.find((each) => each.sessionId === sessionId || each.sdkSessionId === sessionId)
    if (view !== undefined) return { title: nodeTitle((await nodesOf(deps, projectId)).get(view.nodeId), view.nodeId), project: name, link: { kind: 'session', projectId, nodeId: view.nodeId } }
  }
  return { title: sessionId, project: null, link: null }
}

/** What a function answers now of the fields `keys`, to know later whether somebody changed them since. */
async function stillOf(deps: PresentDeps, channel: string, input: unknown, keys: readonly string[]): Promise<UndoCall['still']> {
  return { channel, input, value: JSON.stringify(pick(await deps.read(channel, input), keys)) }
}

/** Whether what `undo` puts back is still as Accept left it. */
export async function stillSo(undo: UndoCall, read: PresentDeps['read']): Promise<boolean> {
  const { still } = undo
  if (still === null) return true
  const expected = JSON.parse(still.value) as Record<string, unknown>
  const now = await read(still.channel, still.input)
  if (still.channel === 'schedules.list') {
    const { id } = undo.input as { id: string }
    const schedule = (now as InvokeOutput<'schedules.list'> | null)?.schedules.find((each) => each.id === id)
    return schedule !== undefined && sameValue(pick(fieldsOf(schedule), Object.keys(expected)), expected)
  }
  return sameValue(pick(now, Object.keys(expected)), expected)
}

// ── The general card ─────────────────────────────────────────────────────────────────────────────

const generalRows = (input: unknown): CardRow[] => (input === undefined ? [] : leaves(input).map(({ path, value }) => row(path.length === 0 ? 'Input' : pathWords(path), valueWords(value))))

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
  const base = { title: nameWords(channel.name), about: about === '' ? null : firstSentence(about), link: projectId === null ? null : ({ kind: 'project', projectId } as const) }
  const reader = readerOf(channel.name, deps.has)
  const target = isRecord(input) ? pick(input, ['projectId', 'id', 'root', 'machine']) : {}
  const now = reader === null ? null : await deps.read(reader, Object.keys(target).length === 0 ? undefined : target)
  const { nodeId, sessionId } = pick(input, ['nodeId', 'sessionId'])
  const changed = isRecord(input) ? omit(input, [...Object.keys(target), 'nodeId', 'sessionId']) : input
  const named = [
    ...(project === null ? [] : [row('Project', project)]),
    ...(typeof nodeId === 'string' ? [row('On the Canvas', projectId === null ? nodeId : nodeTitle((await nodesOf(deps, projectId)).get(nodeId), nodeId))] : []),
    ...(typeof sessionId === 'string' ? [row('Session', (await liveSession(deps, sessionId)).title)] : []),
    ...generalRows(omit(target, projectKey === null ? [] : [projectKey])),
  ]
  const keys = isRecord(changed) ? Object.keys(changed) : []
  if (reader === null || !isRecord(now) || keys.length === 0 || !keys.every((key) => key in now)) return { ...base, rows: [...named, ...generalRows(changed)] }
  const rows = settingRows(changed, now)
  const before = { ...pick(input, ['nodeId', 'sessionId']), ...target, ...pick(now, keys) }
  if (!(await deps.valid(channel.name, before))) return { ...base, rows: [...named, ...rows], same: rows.length === 0 }
  return {
    ...base,
    rows: [...named, ...rows],
    same: rows.length === 0,
    note: RETURNS,
    undo: async () => ({ channel: channel.name, input: before, still: await stillOf(deps, reader, Object.keys(target).length === 0 ? undefined : target, keys) }),
  }
}

/** What the card says of a call of `channel` with `input`, as the handler will read it. Throws CallRefused, in words for the model. */
export async function present(channel: InvokeChannel, input: unknown, deps: PresentDeps): Promise<Presented> {
  const own = PRESENTERS[channel.name as InvokeName] as ((input: unknown, deps: PresentDeps) => Promise<Partial<Presented> & { title: string }>) | undefined
  const found = own === undefined ? await general(channel, input, deps) : await own(input, deps)
  return { about: null, rows: [], list: [], note: null, link: null, schedule: null, undo: null, same: false, ...found }
}

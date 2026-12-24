// The form of a Schedule (worfy-schedules tickets 08 and 09): what the person fills in, the rule it makes, the three
// dates main counts for it (`schedules.nextRuns`) and the fields Accept or Save sends. The editor of the Schedules view
// (ScheduleEditor.tsx) and the card of a new Schedule in the Assistant's chat (src/renderer/assistant/
// ScheduleProposalCard.tsx) both hold one; ScheduleFormFields draws it. A card's Edit… hands what is filled in on it to
// the editor through useScheduleDraft, a wrong field too (worfy-polish ticket 397). Where a run of the Project would work,
// or why none can, is main's answer (`schedules.place`, useSchedulePlace; worfy-polish ticket 343).
import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import type { ScheduleView } from '../../shared/ipc/schedules'
import type { ProjectView } from '../../shared/ipc/projects'
import { projectRefusal, scheduleRefusal, type SchedulePlace } from '../../shared/schedules/acceptance'
import { presetOfRule, RULE_DAYS, ruleOfPreset, formatRrule, type RecurrencePreset, type RecurrenceResult, type RecurrenceRule, type RuleDay } from '../../shared/schedules/recurrence'
import type { ScheduleFields } from '../../shared/schedules/schedule'
import type { VendorId } from '../../shared/vendors/vendor'
import { invoke } from '../ipc'
import { useProjects } from '../projects/useProjects'
import { setView } from '../session/navigation'
import { reasonOf } from './useSchedules'

export type PresetName = RecurrencePreset['preset']

/** What the person fills in, as the fields hold it. */
export interface Form {
  name: string
  projectId: string
  vendor: VendorId
  model: string
  prompt: string
  preset: PresetName
  date: string
  time: string
  timeZone: string
  days: RuleDay[]
  monthDay: string
  rrule: string
  globalLimits: boolean
  fiveHour: string
  week: string
}

/** Today in `timeZone`, `YYYY-MM-DD`. */
function today(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(Date.now())
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((each) => each.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** The fields of a Schedule, or of a new one in the open Project and the Machine's time zone. */
function formOf(schedule: ScheduleFields | undefined, timeZone: string, projectId: string): Form {
  if (schedule === undefined) {
    return { name: '', projectId, vendor: 'claude', model: '', prompt: '', preset: 'daily', date: today(timeZone), time: '09:00', timeZone, days: ['MO'], monthDay: '1', rrule: '', globalLimits: true, fiveHour: '80', week: '' }
  }
  const preset = presetOfRule(schedule.rule)
  const own = schedule.limits === 'global' ? null : schedule.limits
  return {
    name: schedule.name,
    projectId: schedule.projectId,
    vendor: schedule.vendor,
    model: schedule.model,
    prompt: schedule.prompt,
    preset: preset.preset,
    date: preset.date,
    time: preset.time,
    timeZone: preset.timeZone,
    days: preset.preset === 'weekly' ? preset.days : ['MO'],
    monthDay: preset.preset === 'monthly' ? String(preset.day) : '1',
    rrule: preset.preset === 'custom' ? preset.rrule : formatRrule(schedule.rule),
    globalLimits: own === null,
    fiveHour: String(own?.fiveHour ?? 80),
    week: own?.week === null || own?.week === undefined ? '' : String(own.week),
  }
}

/** The preset the fields of When make. */
function presetOf(form: Form): RecurrencePreset {
  const start = { date: form.date, time: form.time, timeZone: form.timeZone }
  switch (form.preset) {
    case 'weekly':
      return { preset: 'weekly', days: RULE_DAYS.filter((day) => form.days.includes(day)), ...start }
    case 'monthly':
      return { preset: 'monthly', day: Number(form.monthDay), ...start }
    case 'custom':
      return { preset: 'custom', rrule: form.rrule, ...start }
    default:
      return { preset: form.preset, ...start }
  }
}

/** A share of a Limits window, 1 to 100 %; null when the text is none. */
function share(text: string): number | null {
  const value = Number(text)
  return text.trim() !== '' && Number.isInteger(value) && value >= 1 && value <= 100 ? value : null
}

/** The thresholds of the Limits the fields hold; null when a share is not one. */
function limitsOf(form: Form): ScheduleFields['limits'] | null {
  if (form.globalLimits) return 'global'
  const fiveHour = share(form.fiveHour)
  const week = form.week.trim() === '' ? null : share(form.week)
  if (fiveHour === null || (form.week.trim() !== '' && week === null)) return null
  return { fiveHour, week }
}

/** What main said of a rule: its next dates, or why it refuses it; `key` is the rule asked about. */
type NextAnswer = { key: string; ok: true; dates: number[] } | { key: string; ok: false; error: string }

/** The next dates of `rule`, from main; null while it has not answered for this rule. */
export function useNextRuns(rule: RecurrenceRule | null): NextAnswer | null {
  const key = rule === null ? '' : JSON.stringify(rule)
  const [answer, setAnswer] = useState<NextAnswer | null>(null)
  useEffect(() => {
    if (rule === null) return
    let current = true
    void invoke('schedules.nextRuns', { rule }).then((result) => {
      if (!current) return
      setAnswer(result.ok ? { key, ...result.value } : { key, ok: false, error: reasonOf('schedules.nextRuns', result.error) })
    })
    return () => {
      current = false
    }
    // The rule is the same as long as its text is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return answer !== null && answer.key === key && rule !== null ? answer : null
}

/**
 * Where a run of `project` would work, from main; null while it has not answered for this Project. Asked again when its
 * branch changes, and, after a refusal, when the window gets the focus: the person may have put the folder right.
 */
export function useSchedulePlace(project: Pick<ProjectView, 'id' | 'branch'> | undefined): SchedulePlace | null {
  const projectId = project?.id
  const branch = project?.branch
  const [answer, setAnswer] = useState<{ projectId: string; place: SchedulePlace } | null>(null)
  const [look, setLook] = useState(0)
  useEffect(() => {
    if (projectId === undefined) return
    let current = true
    void invoke('schedules.place', { projectId }).then((result) => {
      if (current) setAnswer({ projectId, place: result.ok ? result.value : { ok: false, error: reasonOf('schedules.place', result.error) } })
    })
    return () => {
      current = false
    }
  }, [projectId, branch, look])
  const place = answer !== null && answer.projectId === projectId ? answer.place : null
  const refused = place?.ok === false
  useEffect(() => {
    if (!refused) return
    const again = (): void => setLook((n) => n + 1)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [refused])
  return place
}

/** A Schedule the Assistant proposed (worfy-schedules ticket 09): its fields as the Assistant left them, and its proposal. */
export interface ScheduleDraft {
  fields: ScheduleFields
  proposalId: string
  /** What the person made of the fields on the card, right or wrong; undefined on the card itself. */
  filled?: { form: Form; ruleTouched: boolean } | undefined
}

export interface ScheduleFormOptions {
  /** The Schedule to change; undefined for a new one. */
  schedule?: ScheduleView | undefined
  /** A new Schedule's fields, filled in by the Assistant (ticket 09); undefined for an empty New schedule. */
  draft?: ScheduleDraft | undefined
  /** The time zone of the Machine: a new rule's. */
  timeZone: string
}

/** In place of a reason while the window has no list of Projects yet. */
export const READING_PROJECTS = 'Reading the projects…'
const READING_REPOSITORIES = 'Reading the repositories of the project…'

/** How long main looks before the line comes: most answers take a few git commands, and a line for that long only flickers. */
export const READING_PLACE_DELAY_MS = 300

/**
 * In place of a reason once an Accept has waited READING_PLACE_DELAY_MS for main's look at the Project (useSchedulePlace):
 * the Profile of a Project over several repositories may take seconds, and so may git on a slow disk.
 */
export function useReadingPlace(waits: boolean): string | null {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!waits) return
    const timer = setTimeout(() => setLate(true), READING_PLACE_DELAY_MS)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [waits])
  return waits && late ? READING_REPOSITORIES : null
}

/** The form of a Schedule: what the person fills in and what it makes — the rule, main's dates, the fields to send. */
export function useScheduleForm({ schedule, draft, timeZone }: ScheduleFormOptions) {
  const projects = useProjects()
  const openProject = projects?.projects.find(({ id }) => id === projects.activeId)?.id ?? projects?.projects[0]?.id ?? ''
  const base: ScheduleFields | undefined = schedule ?? draft?.fields
  const [opened] = useState<Form>(() => draft?.filled?.form ?? formOf(base, timeZone, openProject))
  const [form, setForm] = useState(opened)
  // A rule the person has not touched stays the Schedule's own, as it was written.
  const [ruleTouched, setRuleTouched] = useState(draft?.filled?.ruleTouched ?? base === undefined)

  // The Projects may come after the editor opened: until the person picks one, a new Schedule takes the open one.
  const projectOf = (of: Form): string => (of.projectId === '' ? openProject : of.projectId)
  const projectId = projectOf(form)
  /** The fields say something else than the form opened with; an RRULE counts only while Custom shows it. */
  const saysOf = (of: Form): string => JSON.stringify({ ...of, projectId: projectOf(of), rrule: of.preset === 'custom' ? of.rrule : '' })
  const edited = saysOf(form) !== saysOf(opened)

  const set = <K extends keyof Form>(name: K, value: Form[K], rule = false): void => {
    setForm((before) => ({ ...before, [name]: value }))
    if (rule) setRuleTouched(true)
  }

  const baseRule = base?.rule
  const made: RecurrenceResult = useMemo(() => (ruleTouched || baseRule === undefined ? ruleOfPreset(presetOf(form)) : { ok: true, rule: baseRule }), [form, ruleTouched, baseRule])
  const next = useNextRuns(made.ok ? made.rule : null)
  /** What stands for the rule: main's answer, or why the fields make none. */
  const answer = made.ok ? next : made
  const ruleError = answer !== null && !answer.ok ? answer.error : null
  const limits = limitsOf(form)

  const project = projects?.projects.find(({ id }) => id === projectId)
  const changedConsent = schedule !== undefined && (form.prompt !== schedule.prompt || projectId !== schedule.projectId || form.vendor !== schedule.vendor || form.model.trim() !== schedule.model)
  const accepts = schedule === undefined || schedule.state === 'Needs Accept' || changedConsent

  const fields: ScheduleFields | null =
    made.ok && limits !== null
      ? {
          name: form.name.trim(),
          projectId,
          vendor: form.vendor,
          model: form.model.trim(),
          // The alias the Schedule was accepted with, or the card was filled with, leads to its model only while the model stays.
          modelAlias: base !== undefined && form.model.trim() === base.model ? base.modelAlias : null,
          prompt: form.prompt,
          rule: made.rule,
          limits,
        }
      : null
  const ruleChanged = schedule === undefined || (made.ok && JSON.stringify(made.rule) !== JSON.stringify(schedule.rule))
  const place = useSchedulePlace(project)
  const reading = useReadingPlace(accepts && project !== undefined && place === null)
  const accepted = project === undefined ? undefined : { place }
  const placeRefusal = projects === undefined ? null : projectRefusal(accepted)
  /** Why Accept or Save cannot go, said beside the button; null too while main still counts the dates, for a moment. */
  const refusal =
    projects === undefined && accepts
      ? READING_PROJECTS
      : (scheduleRefusal({ name: form.name, model: form.model, prompt: form.prompt, limits, next: answer }, accepted, { accepts, ruleChanged }) ?? reading)
  /** Accept or Save may go, once nothing is under way: no reason against it, main has counted the dates, and for an Accept it found where a run works. */
  const complete = refusal === null && fields !== null && answer?.ok === true && (!accepts || place !== null)
  return { form, set, edited, projectId, projects: projects?.projects ?? [], project, place, placeRefusal, made, next, ruleError, limits, changedConsent, accepts, fields, refusal, complete, ruleTouched }
}

export type ScheduleForm = ReturnType<typeof useScheduleForm>

/** A draft the editor opens with: Edit… on a card of the Assistant's chat (ticket 09), and what to do after its Accept. */
export const useScheduleDraft = create<{ draft: (ScheduleDraft & { onAccepted: () => void }) | null }>(() => ({ draft: null }))

/** Edit… on a card of a new Schedule in the Assistant's chat: the Schedules view opens, its editor holding what is filled in on the card. */
export function editScheduleDraft(draft: ScheduleDraft & { onAccepted: () => void }): void {
  useScheduleDraft.setState({ draft })
  setView('schedules')
}


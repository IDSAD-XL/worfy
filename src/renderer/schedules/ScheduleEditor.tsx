// The editor of a Schedule (worfy-schedules ticket 08; the spec's section on the Schedules view; owner's decisions Q3,
// Q7, Q13 and Q18 of the grilling): New schedule, Edit, and Review and Accept of one in Needs Accept. It works without the
// Assistant (Q7).
//
// - Fields: Name, Project, Vendor, Model (the exact id: no Vendor lists its models before a Session of it starts, so the
//   person writes it), Prompt (the exact text, monospace, up to 20 000 characters), When — a preset with its date, time,
//   days and Time zone (the Machine's by default), Custom with its RRULE — and the Limits: the global threshold or its own.
// - The rule is made of the fields by the shared code of recurrence.ts, whose text says why it is refused; the three
//   dates of «Next runs:» are main's (`schedules.nextRuns`), by main's clock.
// - A Project without git (projects.list gives it no branch) cannot Accept: each run works in a worktree of its own.
// - A change of Prompt, Project, Vendor or Model needs a new Accept (Q3): the line «This change needs a new Accept» and
//   the button Accept (`schedules.accept`, every field). Any other change is a Save of what changed (`schedules.update`):
//   it keeps the consent. New schedule and a Schedule in Needs Accept always Accept.
// - What is written is what main answers: the view reads the list again, the editor closes. A refusal stays in it.
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import type { ScheduleView } from '../../shared/ipc/schedules'
import { formatRrule, presetOfRule, RULE_DAYS, ruleOfPreset, type RecurrencePreset, type RecurrenceResult, type RecurrenceRule, type RuleDay } from '../../shared/schedules/recurrence'
import { SCHEDULE_NAME_MAX, SCHEDULE_PROMPT_MAX, type ScheduleFields } from '../../shared/schedules/schedule'
import { scheduleThresholdsOf } from '../../shared/settings/app-settings'
import { VENDOR_IDS, vendorLabel, type VendorId } from '../../shared/vendors/vendor'
import { invoke } from '../ipc'
import { useProjects } from '../projects/useProjects'
import { useAppSettings } from '../settings/useAppSettings'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { SchedulesView } from './SchedulesView'
import { readSchedules, reasonOf, useSchedules } from './useSchedules'
import { dateWords } from './words'

type PresetName = RecurrencePreset['preset']

const PRESETS: readonly { value: PresetName; label: string }[] = [
  { value: 'once', label: 'Once' },
  { value: 'hourly', label: 'Hourly' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Custom' },
]

const DAY_LABELS: Readonly<Record<RuleDay, string>> = { MO: 'Mon', TU: 'Tue', WE: 'Wed', TH: 'Thu', FR: 'Fri', SA: 'Sat', SU: 'Sun' }

const FORM = { kind: 'form' } as const

export const NEEDS_GIT = 'Schedules need a git repository: each run works in its own worktree.'
export const NEEDS_ACCEPT = 'This change needs a new Accept'

/** What the person fills in, as the fields hold it. */
interface Form {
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
function formOf(schedule: ScheduleView | undefined, timeZone: string, projectId: string): Form {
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

/** Every time zone Intl knows, with `current` among them. */
function zones(current: string): string[] {
  const known = Intl.supportedValuesOf('timeZone')
  return known.includes(current) ? known : [current, ...known]
}

/** A label and its control: the label names the control by its id. */
function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="w-sch-field">
      <label className="w-sch-field__label" htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {hint !== undefined ? <p className="w-sch-muted">{hint}</p> : null}
    </div>
  )
}

/** What main said of a rule: its next dates, or why it refuses it; `key` is the rule asked about. */
type NextAnswer = { key: string; ok: true; dates: number[] } | { key: string; ok: false; error: string }

/** The next dates of `rule`, from main; null while it has not answered for this rule. */
function useNextRuns(rule: RecurrenceRule | null): NextAnswer | null {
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

export interface ScheduleEditorProps {
  /** The Schedule to change; undefined for New schedule. */
  schedule?: ScheduleView | undefined
  /** The time zone of the Machine: a new rule's. */
  timeZone: string
  /** After Accept, Save or Cancel. */
  onClose: () => void
}

export function ScheduleEditor({ schedule, timeZone, onClose }: ScheduleEditorProps) {
  const projects = useProjects()
  const globalFiveHour = useAppSettings((settings) => scheduleThresholdsOf(settings).fiveHour)
  const openProject = projects?.projects.find(({ id }) => id === projects.activeId)?.id ?? projects?.projects[0]?.id ?? ''
  const [form, setForm] = useState<Form>(() => formOf(schedule, timeZone, openProject))
  // A rule the person has not touched stays the Schedule's own, as it was written.
  const [ruleTouched, setRuleTouched] = useState(schedule === undefined)
  const [pending, setPending] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)

  // The Projects may come after the editor opened: until the person picks one, a new Schedule takes the open one.
  const projectId = form.projectId === '' ? openProject : form.projectId

  const set = <K extends keyof Form>(name: K, value: Form[K], rule = false): void => {
    setForm((before) => ({ ...before, [name]: value }))
    if (rule) setRuleTouched(true)
  }

  const made: RecurrenceResult = useMemo(() => (ruleTouched || schedule === undefined ? ruleOfPreset(presetOf(form)) : { ok: true, rule: schedule.rule }), [form, ruleTouched, schedule])
  const next = useNextRuns(made.ok ? made.rule : null)
  const ruleError = !made.ok ? made.error : next !== null && !next.ok ? next.error : null
  const limits = limitsOf(form)

  const project = projects?.projects.find(({ id }) => id === projectId)
  const noGit = project !== undefined && project.branch === null
  const changedConsent = schedule !== undefined && (form.prompt !== schedule.prompt || projectId !== schedule.projectId || form.vendor !== schedule.vendor || form.model.trim() !== schedule.model)
  const accepts = schedule === undefined || schedule.state === 'Needs Accept' || changedConsent

  const fields: ScheduleFields | null =
    made.ok && limits !== null
      ? {
          name: form.name.trim(),
          projectId,
          vendor: form.vendor,
          model: form.model.trim(),
          // The alias the Schedule was accepted with leads to its model only while the model stays.
          modelAlias: schedule !== undefined && form.model.trim() === schedule.model ? schedule.modelAlias : null,
          prompt: form.prompt,
          rule: made.rule,
          limits,
        }
      : null
  const filled = fields !== null && fields.name !== '' && fields.model !== '' && fields.prompt.trim() !== '' && next?.ok === true
  const ready = filled && !pending && (!accepts || (project !== undefined && !noGit))

  /** What a Save changes: the fields that differ from the Schedule's. */
  const changes = (all: ScheduleFields, before: ScheduleView): Partial<ScheduleFields> => {
    const changed: Partial<ScheduleFields> = {}
    if (all.name !== before.name) changed.name = all.name
    if (ruleTouched && JSON.stringify(all.rule) !== JSON.stringify(before.rule)) changed.rule = all.rule
    if (JSON.stringify(all.limits) !== JSON.stringify(before.limits)) changed.limits = all.limits
    return changed
  }

  const submit = async (): Promise<void> => {
    if (!ready || fields === null) return
    setPending(true)
    setRefused(null)
    const [channel, result] =
      schedule === undefined
        ? (['schedules.create', await invoke('schedules.create', { fields, from: FORM })] as const)
        : accepts
          ? (['schedules.accept', await invoke('schedules.accept', { id: schedule.id, fields, from: FORM })] as const)
          : (['schedules.update', await invoke('schedules.update', { id: schedule.id, fields: changes(fields, schedule) })] as const)
    setPending(false)
    if (!result.ok) {
      setRefused(reasonOf(channel, result.error))
      return
    }
    await readSchedules()
    onClose()
  }

  const close = (): void => {
    // Under way: closing would look like a Cancel.
    if (!pending) onClose()
  }

  const title = schedule === undefined ? 'New schedule' : 'Edit schedule'
  const projectOptions = projects?.projects ?? []
  return (
    <Dialog open onClose={close} label={title} className="w-sch-dialog w-sch-editor" closeOnBackdrop={false} initialFocus={(dialog) => dialog.querySelector('input')}>
      <h2 className="w-sch-editor__title">{title}</h2>
      <Field label="Name">{(id) => <input id={id} className="w-sch-input" value={form.name} maxLength={SCHEDULE_NAME_MAX} onChange={(event) => set('name', event.target.value)} />}</Field>
      <Field label="Project">
        {(id) => (
          <select id={id} className="w-sch-input" value={projectId} onChange={(event) => set('projectId', event.target.value)}>
            {projectOptions.map(({ id: value, name }) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
            {project === undefined && projectId !== '' ? <option value={projectId}>Project not found</option> : null}
          </select>
        )}
      </Field>
      {noGit ? (
        <p className="w-sch-error" data-testid="schedule-needs-git">
          {NEEDS_GIT}
        </p>
      ) : null}
      <Field label="Vendor">
        {(id) => (
          <select id={id} className="w-sch-input" value={form.vendor} onChange={(event) => set('vendor', event.target.value as VendorId)}>
            {VENDOR_IDS.map((vendor) => (
              <option key={vendor} value={vendor}>
                {vendorLabel(vendor)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Model" hint="The exact model id; Accept consents to this model.">
        {(id) => <input id={id} className="w-sch-input w-sch-input--mono" value={form.model} spellCheck={false} onChange={(event) => set('model', event.target.value)} />}
      </Field>
      <Field label="Prompt">
        {(id) => (
          <textarea id={id} className="w-sch-input w-sch-input--mono w-sch-editor__prompt" value={form.prompt} maxLength={SCHEDULE_PROMPT_MAX} rows={6} spellCheck={false} onChange={(event) => set('prompt', event.target.value)} />
        )}
      </Field>
      <div className="w-sch-editor__row">
        <Field label="When">
          {(id) => (
            <select
              id={id}
              className="w-sch-input"
              value={form.preset}
              onChange={(event) => {
                const preset = event.target.value as PresetName
                // Custom begins with the rule the fields made, as RRULE.
                if (preset === 'custom' && form.rrule === '' && made.ok) set('rrule', formatRrule(made.rule), true)
                set('preset', preset, true)
              }}
            >
              {PRESETS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Date">{(id) => <input id={id} type="date" className="w-sch-input" value={form.date} onChange={(event) => set('date', event.target.value, true)} />}</Field>
        <Field label="Time">{(id) => <input id={id} type="time" className="w-sch-input" value={form.time} onChange={(event) => set('time', event.target.value, true)} />}</Field>
        <Field label="Time zone">
          {(id) => (
            <select id={id} className="w-sch-input" value={form.timeZone} onChange={(event) => set('timeZone', event.target.value, true)}>
              {zones(form.timeZone).map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {form.preset === 'weekly' ? (
        <fieldset className="w-sch-editor__days">
          <legend className="w-sch-field__label">Days</legend>
          {RULE_DAYS.map((day) => (
            <label key={day} className="w-sch-editor__day">
              <input
                type="checkbox"
                checked={form.days.includes(day)}
                onChange={(event) => set('days', event.target.checked ? [...form.days, day] : form.days.filter((each) => each !== day), true)}
              />
              {DAY_LABELS[day]}
            </label>
          ))}
        </fieldset>
      ) : null}
      {form.preset === 'monthly' ? (
        <Field label="Day of month">{(id) => <input id={id} type="number" min={1} max={31} className="w-sch-input" value={form.monthDay} onChange={(event) => set('monthDay', event.target.value, true)} />}</Field>
      ) : null}
      {form.preset === 'custom' ? (
        <Field label="RRULE">{(id) => <input id={id} className="w-sch-input w-sch-input--mono" value={form.rrule} spellCheck={false} onChange={(event) => set('rrule', event.target.value, true)} />}</Field>
      ) : null}
      {ruleError !== null ? (
        <p className="w-sch-error" data-testid="schedule-rule-error">
          {ruleError}
        </p>
      ) : null}
      <div className="w-sch-editor__next" data-testid="schedule-next-runs">
        <span className="w-sch-field__label">Next runs:</span>
        {next?.ok === true && made.ok ? (
          next.dates.length === 0 ? (
            <span className="w-sch-muted">No dates left</span>
          ) : (
            <ul className="w-sch-editor__dates">
              {next.dates.map((date) => (
                <li key={date} data-testid="schedule-next-run">
                  {dateWords(date, { rule: made.rule.timeZone, machine: timeZone })}
                </li>
              ))}
            </ul>
          )
        ) : null}
      </div>
      <fieldset className="w-sch-editor__limits">
        <legend className="w-sch-field__label">Limits</legend>
        <label className="w-sch-editor__day">
          <input type="checkbox" checked={form.globalLimits} onChange={(event) => set('globalLimits', event.target.checked)} />
          {`Use global threshold (${globalFiveHour} %)`}
        </label>
        {!form.globalLimits ? (
          <div className="w-sch-editor__row">
            <Field label="5-hour window threshold">{(id) => <input id={id} type="number" min={1} max={100} className="w-sch-input" value={form.fiveHour} onChange={(event) => set('fiveHour', event.target.value)} />}</Field>
            <Field label="Weekly threshold" hint="Empty: no weekly threshold.">
              {(id) => <input id={id} type="number" min={1} max={100} className="w-sch-input" value={form.week} placeholder="Off" onChange={(event) => set('week', event.target.value)} />}
            </Field>
          </div>
        ) : null}
        {limits === null ? <p className="w-sch-error">A threshold is a share from 1 to 100 %.</p> : null}
      </fieldset>
      {changedConsent ? <p className="w-sch-editor__accept-line">{NEEDS_ACCEPT}</p> : null}
      {refused !== null ? (
        <p className="w-sch-error" role="alert">
          {refused}
        </p>
      ) : null}
      <div className="w-sch-dialog__buttons">
        <Button aria-disabled={pending} onClick={close}>
          Cancel
        </Button>
        <Button variant="primary" aria-disabled={!ready} onClick={() => void submit()}>
          {accepts ? 'Accept' : 'Save'}
        </Button>
      </div>
    </Dialog>
  )
}

/** The Schedules view with its editor: New schedule, Edit, and Review and Accept open it (the shell mounts this). */
export function SchedulesWithEditor() {
  const { timeZone } = useSchedules()
  // `schedule` undefined: New schedule.
  const [editing, setEditing] = useState<{ schedule: ScheduleView | undefined } | null>(null)
  return (
    <>
      <SchedulesView onNew={() => setEditing({ schedule: undefined })} onEdit={(schedule) => setEditing({ schedule })} />
      {editing !== null ? (
        <ScheduleEditor schedule={editing.schedule} timeZone={timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone} onClose={() => setEditing(null)} />
      ) : null}
    </>
  )
}

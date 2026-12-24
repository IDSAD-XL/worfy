// The editor of a Schedule (worfy-schedules ticket 08; the spec's section on the Schedules view; owner's decisions Q3,
// Q7, Q13 and Q18 of the grilling): New schedule, Edit, and Review and Accept of one in Needs Accept. It works without the
// Assistant (Q7).
//
// - Fields: Name, Project, Vendor, Model (the exact id: no Vendor lists its models before a Session of it starts, so the
//   person writes it), Prompt (the exact text, monospace, up to 20 000 characters), When — a preset with its date, time,
//   days and Time zone (the Machine's by default), Custom with its RRULE — and the Limits: the global threshold or its own.
// - The rule is made of the fields by the shared code of recurrence.ts, whose text says why it is refused; the three
//   dates of «Next runs:» are main's (`schedules.nextRuns`), by main's clock.
// - A Project where a run finds no repository, or not each one its Profile names, cannot Accept; the line under the field
//   says why, and names the one that is missing. «Runs in:» names the repositories of a Project over several: a run works
//   in all of them, so there is nothing to choose (worfy-polish ticket 343).
// - A prompt that calls a private skill of the Project, with Vendor Codex: a line says that a run there does not have it
//   (CodexSkills; worfy-polish ticket 369). It holds no Accept.
// - An inactive Accept or Save says why right above the buttons, and names that line in aria-describedby (WhyInactive;
//   worfy-polish ticket 341); the check is scheduleRefusal (src/shared/schedules/acceptance.ts).
// - A change of Prompt, Project, Vendor or Model needs a new Accept (Q3): the line «This change needs a new Accept» and
//   the button Accept (`schedules.accept`, every field). Any other change is a Save of what changed (`schedules.update`):
//   it keeps the consent. New schedule and a Schedule in Needs Accept always Accept.
// - What is written is what main answers: the view reads the list again, the editor closes. A refusal stays in it.
// - The card of a new Schedule in the Assistant's chat (worfy-schedules ticket 09) has the same fields: the form is
//   useScheduleForm (schedule-form.ts) and ScheduleFormFields, which both draw. Its Edit… opens this editor with
//   what is filled in on the card (editScheduleDraft), and its Accept names the proposal (`from: chat`).
// - Esc and Cancel over unsaved edits ask first, as Edit profile does (projects/useDiscardQuestion.ts; worfy-polish
//   ticket 397); without edits they close at once. A press beside the window never closes it.
import { useId, useState, type ReactNode } from 'react'
import type { ScheduleView } from '../../shared/ipc/schedules'
import { codexSkillsLine, NOT_A_SHARE, runsInLine, type SchedulePlace } from '../../shared/schedules/acceptance'
import { formatRrule, RULE_DAYS, type RuleDay } from '../../shared/schedules/recurrence'
import { SCHEDULE_NAME_MAX, SCHEDULE_PROMPT_MAX, type ScheduledRun, type ScheduleFields } from '../../shared/schedules/schedule'
import { scheduleThresholdsOf } from '../../shared/settings/app-settings'
import { VENDOR_IDS, vendorLabel, type VendorId } from '../../shared/vendors/vendor'
import { invoke } from '../ipc'
import { DiscardQuestion } from '../projects/DiscardQuestion'
import { useDiscardQuestion } from '../projects/useDiscardQuestion'
import { useAppSettings } from '../settings/useAppSettings'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { useScheduleDraft, useScheduleForm, type PresetName, type ScheduleForm, type ScheduleFormOptions } from './schedule-form'
import { RemoveWorktreeDialog } from './ScheduleHistory'
import { SchedulesView } from './SchedulesView'
import { readSchedules, reasonOf, useSchedules } from './useSchedules'
import { dateWords } from './words'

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

export const NEEDS_ACCEPT = 'This change needs a new Accept'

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

/** Why the button of `id`'s aria-describedby is inactive; nothing while it is active. */
export function WhyInactive({ id, text, className = '' }: { id: string; text: string | null; className?: string }) {
  return text === null ? null : (
    <p id={id} className={`w-sch-muted ${className}`.trim()} data-testid="schedule-why-inactive">
      {text}
    </p>
  )
}

/** «Runs in: api, apps/web», for a Project over several repositories only. */
export function RunsIn({ place, className = '' }: { place: SchedulePlace | null; className?: string }) {
  const line = runsInLine(place)
  return line === null ? null : (
    <p className={`w-sch-muted w-sch-runs-in ${className}`.trim()} data-testid="schedule-runs-in">
      {line}
    </p>
  )
}

/** That a run on Codex does not have the skill of the Project its prompt calls; nothing else has a line. */
export function CodexSkills({ of, place, className = '' }: { of: Pick<ScheduleFields, 'vendor' | 'prompt'>; place: SchedulePlace | null; className?: string }) {
  const line = codexSkillsLine(of, place)
  return line === null ? null : (
    <p className={`w-sch-editor__accept-line ${className}`.trim()} data-testid="schedule-codex-skills">
      {line}
    </p>
  )
}

/** The fields of a Schedule, the editor's and those of the card in the Assistant's chat (ticket 09). */
export function ScheduleFormFields({ state, timeZone }: { state: ScheduleForm; timeZone: string }) {
  const globalFiveHour = useAppSettings((settings) => scheduleThresholdsOf(settings).fiveHour)
  const { form, set, projectId, project, place, placeRefusal, made, next, ruleError, limits, changedConsent } = state
  return (
    <>
      <Field label="Name">{(id) => <input id={id} className="w-sch-input" value={form.name} maxLength={SCHEDULE_NAME_MAX} onChange={(event) => set('name', event.target.value)} />}</Field>
      <Field label="Project">
        {(id) => (
          <select id={id} className="w-sch-input" value={projectId} onChange={(event) => set('projectId', event.target.value)}>
            {state.projects.map(({ id: value, name }) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
            {project === undefined && projectId !== '' ? <option value={projectId}>Project not found</option> : null}
          </select>
        )}
      </Field>
      {placeRefusal !== null ? (
        <p className="w-sch-error" data-testid="schedule-place-refusal">
          {placeRefusal}
        </p>
      ) : null}
      <RunsIn place={place} />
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
      <CodexSkills of={form} place={place} />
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
        {limits === null ? <p className="w-sch-error">{NOT_A_SHARE}</p> : null}
      </fieldset>
      {changedConsent ? <p className="w-sch-editor__accept-line">{NEEDS_ACCEPT}</p> : null}
    </>
  )
}

export interface ScheduleEditorProps extends ScheduleFormOptions {
  /** After Accept, Save or Cancel. */
  onClose: () => void
  /** After the Accept of a draft (ticket 09): its card is done. */
  onAccepted?: (() => void) | undefined
}

export function ScheduleEditor({ schedule, draft, timeZone, onClose, onAccepted }: ScheduleEditorProps) {
  const state = useScheduleForm({ schedule, draft, timeZone })
  const [pending, setPending] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const { accepts, fields, refusal, ruleTouched } = state
  const whyId = useId()
  const ready = state.complete && !pending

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
    const from = draft === undefined ? FORM : ({ kind: 'chat', proposalId: draft.proposalId } as const)
    const [channel, result] =
      schedule === undefined
        ? (['schedules.create', await invoke('schedules.create', { fields, from })] as const)
        : accepts
          ? (['schedules.accept', await invoke('schedules.accept', { id: schedule.id, fields, from: FORM })] as const)
          : (['schedules.update', await invoke('schedules.update', { id: schedule.id, fields: changes(fields, schedule) })] as const)
    if (!result.ok) {
      setPending(false)
      setRefused(reasonOf(channel, result.error))
      return
    }
    // Under way until it closes: Esc has nothing to ask about, and a second press would send it twice.
    await readSchedules()
    onAccepted?.()
    onClose()
  }

  const { asking, close: closeOrAsk, keep, answerByEdit, cancelButton } = useDiscardQuestion({ edited: state.edited, onClose })
  const close = (): void => {
    // Under way: closing would look like a Cancel.
    if (!pending) closeOrAsk()
  }
  const set: ScheduleForm['set'] = (...change) => {
    answerByEdit()
    state.set(...change)
  }

  const title = schedule === undefined ? 'New schedule' : 'Edit schedule'
  return (
    <Dialog open onClose={close} label={title} className="w-sch-dialog w-sch-editor" closeOnBackdrop={false} initialFocus={(dialog) => dialog.querySelector('input')}>
      <h2 className="w-sch-editor__title">{title}</h2>
      <ScheduleFormFields state={{ ...state, set }} timeZone={timeZone} />
      {refused !== null ? (
        <p className="w-sch-error" role="alert">
          {refused}
        </p>
      ) : null}
      <WhyInactive id={whyId} text={refusal} />
      <div className="w-sch-dialog__buttons">
        {asking ? (
          <DiscardQuestion onKeep={keep} onDiscard={onClose} Answer={Button} />
        ) : (
          <>
            <Button ref={cancelButton} aria-disabled={pending} onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" aria-disabled={!ready} aria-describedby={refusal === null ? undefined : whyId} onClick={() => void submit()}>
              {accepts ? 'Accept' : 'Save'}
            </Button>
          </>
        )}
      </div>
    </Dialog>
  )
}

/**
 * The Schedules view with its editor: New schedule, Edit, Review and Accept and a card's Edit… open it (the shell mounts
 * this); Remove worktree of a history line opens its dialog (worfy-polish 218).
 */
export function SchedulesWithEditor() {
  const { timeZone } = useSchedules()
  const machineZone = timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone
  // `schedule` undefined: New schedule.
  const [editing, setEditing] = useState<{ schedule: ScheduleView | undefined } | null>(null)
  const [removing, setRemoving] = useState<{ schedule: ScheduleView; run: ScheduledRun } | null>(null)
  const draft = useScheduleDraft((state) => state.draft)
  return (
    <>
      <SchedulesView onNew={() => setEditing({ schedule: undefined })} onEdit={(schedule) => setEditing({ schedule })} onRemoveWorktree={(schedule, run) => setRemoving({ schedule, run })} />
      {removing !== null ? <RemoveWorktreeDialog key={removing.run.id} schedule={removing.schedule} run={removing.run} onClose={() => setRemoving(null)} /> : null}
      {draft !== null ? (
        <ScheduleEditor key={draft.proposalId} draft={draft} timeZone={machineZone} onAccepted={draft.onAccepted} onClose={() => useScheduleDraft.setState({ draft: null })} />
      ) : editing !== null ? (
        <ScheduleEditor schedule={editing.schedule} timeZone={machineZone} onClose={() => setEditing(null)} />
      ) : null}
    </>
  )
}

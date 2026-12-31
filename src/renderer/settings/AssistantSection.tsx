// Settings → Assistant (worfy-assistant tickets 15 and 25; owner's decisions 5, 7, 10, 17 and 20; stories 12–15, 17–20,
// 34 and 35), after the prototype Card the owner accepted: four tabs.
// - General: the switch of the Assistant on this Mac (off until turned on; on, only worfy's own duties work and each
//   outside source is turned on by itself) with «On since …», what the chat may do (worfy-polish 556), the work hours
//   (days, one window, the time zone), each
//   check of a source — on, interval, sleep outside work hours — with its failures in a row and Check now (ticket 22),
//   and the notifications: the speech card in the window (urgent and batched, urgent only, none) and the system one.
// - Duties: each duty on or off, its threshold, the Projects of this Machine it covers, the mode of each action (only
//   the modes the action may have), its counters and its pause with Resume; how many ignored or disliked items in a row
//   pause a duty.
// - Usage and limits: the tokens of the day or the week by source, by wake and for the conversation, the share of each
//   Limits window marked as an estimate — the week's by the Limits ledger once it has one (worfy-limits-ledger ticket
//   10, Q8 (a)), else from the Assistant's own cost — and the daily limit of automatic wakes.
// - Memory: the rules the user's dislikes wrote, each with Delete.
// The switch, the work hours, the checks, the notifications and the daily limit are app settings of this Machine
// (`assistant` and `assistantSchedule`); the rest is main's (useAssistantSettings.ts). The texts are English (docs/design/BRIEF.md).
//
// Above the tabs is where the Assistant works (AssistantHomeRow.tsx; worfy-assistant-home ticket 05). On the Machine of a
// pair where it does not, the section shows the settings of the other one, inactive; only the notifications are its own.
import { createContext, use, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { BUILTIN_DUTIES, DUTY_ACTION_MODES, type DutyActionMode } from '../../shared/assistant/duties'
import type { PairView } from '../../shared/assistant/pair'
import { CHECK_KINDS, checkSettingsOf, workHoursOf, type AssistantScheduleSettings, type CheckKind, type CheckSettings } from '../../shared/assistant/schedule/settings'
import { DEFAULT_WORK_HOURS, machineTimeZone, WEEKDAYS, type WorkHours } from '../../shared/assistant/schedule/work-hours'
import { ACTION_LABELS, CHECK_LABELS, intervalText, MODE_LABELS, minuteText } from '../../shared/assistant/settings-change'
import type { AssistantSettingsView, HomeChoice, JiraSitesView, SettingsCheck, SettingsDuty, UsagePeriodView } from '../../shared/assistant/settings-view'
import {
  assistantOn,
  assistantOnSince,
  chatRightsOf,
  DAILY_WAKE_LIMIT_BOUNDS,
  dailyWakeLimitOf,
  inWindowOf,
  systemNoticesOf,
  type AssistantSettings,
  type AssistantChatRights,
  type InWindowNotices,
} from '../../shared/assistant/settings'
import type { AppSettingsPatch } from '../../shared/settings/app-settings'
import { tokensFine } from '../../shared/usage/tokens-text'
import { forgetRule } from '../assistant/useAssistant'
import { useNow } from '../limits/useLimits'
import { useKeptFocus } from '../theme/kept-focus'
import { SpinnerWords } from '../theme/kit/Spinner'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import { ToggleGroup, ToggleGroupItem } from '../theme/kit/ToggleGroup'
import { Select, type SelectOption } from '../theme/Select'
import './assistant-settings.css'
import { SettingRow, SettingSwitch } from './controls'
import { setAppSettings, useAppSettings } from './useAppSettings'
import { failureLine, limitsWaitLine, onSinceText, timeText } from './assistant-settings-format'
import { AssistantHomeRow } from './AssistantHomeRow'
import { checkNow, configureDuty, PAIR_ROW, resumeDuty, setJiraSite, setPauseAfter, useAssistantPair, useAssistantSettings } from './useAssistantSettings'
import { useSettingsShown, type SettingsRow, type SettingsRows } from './search'
import type { SettingsGroup, SettingsIconName } from './sections'

export const order = 45
export const title = 'Assistant'
export const group: SettingsGroup = 'Agents'
export const icon: SettingsIconName = 'spark'

type SettingsTab = 'general' | 'duties' | 'usage' | 'memory'

const TABS: readonly { tab: SettingsTab; label: string }[] = [
  { tab: 'general', label: 'General' },
  { tab: 'duties', label: 'Duties' },
  { tab: 'usage', label: 'Usage and limits' },
  { tab: 'memory', label: 'Memory' },
]

const CHECK_WORDS = 'checks check source interval sleep outside work hours'

const GENERAL_ROWS = {
  // The section names the computer itself (PairView.self).
  on: { label: 'Assistant on this Mac', words: 'turn on off PC' },
  chat: { label: 'What the chat may do', words: 'rights access permissions full everything files commands web Masking' },
  days: { label: 'Work days', description: 'Checks that sleep wait outside work hours. Urgent items still reach you.', words: 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday weekend' },
  hours: { label: 'Work hours', words: 'quiet time from to' },
  zone: { label: 'Time zone', words: 'UTC' },
  slack: { label: CHECK_LABELS.slack, words: CHECK_WORDS },
  jira: { label: CHECK_LABELS.jira, words: CHECK_WORDS },
  'main-ci': { label: CHECK_LABELS['main-ci'], words: CHECK_WORDS },
  inWindow: { label: 'In the window', description: 'A speech card next to the Assistant icon, one at a time.', words: 'notifications urgent batched none' },
  system: { label: 'System notifications', description: 'Titled “worfy Assistant”, when worfy is not in front.', words: 'urgent' },
} satisfies SettingsRows & Record<CheckKind, SettingsRow>

const PAUSE_AFTER = { label: 'Pause a duty after', description: 'Ignored suggestions or dislikes in a row.', words: 'duties' } satisfies SettingsRow
/** By the id of the duty; a rule of a Project is a duty too, which only the section itself knows. */
const DUTY_ROWS: SettingsRows = Object.fromEntries(BUILTIN_DUTIES.map((duty) => [duty.id, { label: duty.title, words: 'duty duties threshold Projects mode' }]))

const USAGE = { label: 'Assistant’s usage', words: 'tokens Limits estimate wakes today week' } satisfies SettingsRow
const WAKE_LIMIT = { label: 'Daily limit of automatic wakes', words: 'usage budget a day' } satisfies SettingsRow
const MEMORY = { label: 'Memory', words: 'rules dislikes delete' } satisfies SettingsRow

export const searchRows: SettingsRows = { pair: PAIR_ROW, ...GENERAL_ROWS, pauseAfter: PAUSE_AFTER, ...DUTY_ROWS, usage: USAGE, wakeLimit: WAKE_LIMIT, memory: MEMORY }

/** The tab each row stands on. */
const TAB_ROWS: Readonly<Record<SettingsTab, readonly SettingsRow[]>> = {
  general: Object.values(GENERAL_ROWS),
  duties: [PAUSE_AFTER, ...Object.values(DUTY_ROWS)],
  usage: [USAGE, WAKE_LIMIT],
  memory: [MEMORY],
}

const DAY_NAMES: Readonly<Record<(typeof WEEKDAYS)[number], string>> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' }

/** The options of a time of day: every half hour, with the current one among them. */
function minuteOptions(current: number): SelectOption[] {
  const minutes = new Set<number>(Array.from({ length: 48 }, (_unused, half) => half * 30))
  minutes.add(current)
  return [...minutes].sort((a, b) => a - b).map((minute) => ({ value: String(minute), label: minuteText(minute) }))
}

/** The zones offered: the Machine's own (`own` names it), UTC, every zone Intl knows, and the current one. */
function zoneOptions(current: string | undefined, own: string): SelectOption[] {
  const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  const zones = [...new Set<string>(['UTC', ...known, ...(current === undefined ? [] : [current])])]
  return [{ value: '', label: own }, ...zones.map((zone) => ({ value: zone, label: zone }))]
}

const INTERVALS = [5, 10, 15, 20, 30, 60, 120, 240, 480, 1440] as const

const withCurrent = (values: readonly number[], current: number): number[] => [...new Set<number>([...values, current])].sort((a, b) => a - b)

const WINDOW_LABELS: Readonly<Record<string, string>> = { five_hour: '5-hour window', seven_day: 'weekly window' }

const CHAT_RIGHTS_OPTIONS: readonly SelectOption<AssistantChatRights>[] = [
  { value: 'everything', label: 'Everything' },
  { value: 'own-data', label: 'Only worfy’s own data' },
]
/** What each choice means; both say when it holds. */
const CHAT_RIGHTS_TEXT: Readonly<Record<AssistantChatRights, string>> = {
  everything: 'Files, commands, the web, GitHub as each Project’s account, your skills and MCP servers. Assistant’s own wakes never have this. Masking does not work in this chat: what you write and what it reads goes to the model as it is. Holds from your next message.',
  'own-data': 'It reads what worfy knows and proposes; no files, commands or web. Holds from your next message.',
}

const IN_WINDOW_OPTIONS: readonly SelectOption<InWindowNotices>[] = [
  { value: 'batched', label: 'Urgent and batched' },
  { value: 'urgent', label: 'Urgent only' },
  { value: 'none', label: 'None: the list only' },
]

function useChoose(): [string | undefined, (patch: AppSettingsPatch) => void] {
  const [problem, setProblem] = useState<string>()
  return [problem, (patch) => void setAppSettings(patch).then(setProblem)]
}

/** Where the Assistant works when that is the other Machine of the pair, with the app settings it goes by there. */
interface Home {
  machine: string
  choice: HomeChoice
}

interface Place {
  /** What the texts call this computer. */
  self: PairView['self']
  home: Home | null
  /** The settings of the Assistant itself are read here, not changed: those of the home, or it is not known yet whose they are. */
  held: boolean
}

const PlaceContext = createContext<Place>({ self: 'Mac', home: null, held: false })

/** What the Assistant goes by: the app settings of this Machine, or those of the home. */
function useShown<T>(select: (settings: AssistantSettings & AssistantScheduleSettings) => T): T {
  const { home } = use(PlaceContext)
  const own = useAppSettings(select)
  return home === null ? own : select(home.choice)
}

/** Settings of the Assistant itself. */
function Held({ children }: { children: ReactNode }): ReactElement {
  return (
    <fieldset className="w-asst-set__held" disabled={use(PlaceContext).held}>
      {children}
    </fieldset>
  )
}

/** A list in Held: the fieldset alone would leave its open list open. */
function HeldSelect<T extends string>(props: Omit<ComponentProps<typeof Select<T>>, 'disabled'>): ReactElement {
  return <Select {...props} disabled={use(PlaceContext).held} />
}

function WorkHoursRows({ hours, choose }: { hours: WorkHours; choose: (hours: WorkHours) => void }): ReactElement {
  const { home, self } = use(PlaceContext)
  const first = hours.windows[0] ?? DEFAULT_WORK_HOURS.windows[0]!
  const others = hours.windows.slice(1)
  const setWindow = (edge: 'from' | 'to', minute: number): void => {
    const next = { ...first, [edge]: minute }
    if (next.from !== next.to) choose({ ...hours, windows: [next, ...others] })
  }
  return (
    <>
      <SettingRow row={GENERAL_ROWS.days} testId="settings-assistant-days">
        <span className="w-asst-set__days">
          {WEEKDAYS.map((day) => {
            const on = hours.days.includes(day)
            return (
              <button
                key={day}
                type="button"
                className="w-asst-set__day"
                aria-pressed={on}
                // The last day stays: work hours need one.
                disabled={on && hours.days.length === 1}
                onClick={() => choose({ ...hours, days: WEEKDAYS.filter((each) => (each === day ? !on : hours.days.includes(each))) })}
              >
                {DAY_NAMES[day]}
              </button>
            )
          })}
        </span>
      </SettingRow>
      <SettingRow row={GENERAL_ROWS.hours} description={others.length > 0 ? `Also ${others.map((each) => `${minuteText(each.from)}–${minuteText(each.to)}`).join(', ')}.` : 'A window may go across midnight.'}>
        <span className="w-asst-set__inline">
          <HeldSelect aria-label="Work hours from" value={String(first.from)} options={minuteOptions(first.from)} onChange={(value) => setWindow('from', Number(value))} />
          <span className="w-asst-set__muted">to</span>
          <HeldSelect aria-label="Work hours to" value={String(first.to)} options={minuteOptions(first.to)} onChange={(value) => setWindow('to', Number(value))} />
        </span>
      </SettingRow>
      <SettingRow row={GENERAL_ROWS.zone}>
        <HeldSelect
          aria-label="Time zone"
          value={hours.timeZone ?? ''}
          options={zoneOptions(hours.timeZone, home === null ? `This ${self}'s zone (${machineTimeZone()})` : `The zone of ${home.machine}`)}
          onChange={(value) => choose({ days: hours.days, windows: hours.windows, ...(value === '' ? {} : { timeZone: value }) })}
        />
      </SettingRow>
    </>
  )
}

/** The Jira sites the claude.ai connectors give, each with a switch, and the connectors whose sites are not known yet. */
function JiraSites({ sites, waiting }: JiraSitesView): ReactElement | null {
  if (sites.length + waiting.length === 0) return null
  return (
    <ul className="w-asst-set__sites" aria-label="Jira sites" data-testid="settings-assistant-jira-sites">
      {sites.map((site) => (
        <li key={site.id} className="w-asst-set__site">
          <span className="w-asst-set__site-text">
            {site.name}
            {site.reason === null ? null : <span className="w-asst-set__reason">Not checked: {site.reason}</span>}
          </span>
          <SettingSwitch label={`Check ${site.name}`} checked={site.on} onChange={(next) => void setJiraSite(site.id, next)} />
        </li>
      ))}
      {waiting.map((connector) => (
        <li key={connector.name} className="w-asst-set__site">
          <span className="w-asst-set__site-text">
            {connector.name}
            <span className="w-asst-set__reason">Its sites are not known: {connector.reason}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

function CheckRow({ kind, check, jira, choose }: { kind: CheckKind; check: SettingsCheck | undefined; jira?: JiraSitesView | undefined; choose: (patch: AppSettingsPatch) => void }): ReactElement {
  // One value per selector: a selector that builds an object would give a new one on every render.
  const settings = {
    enabled: useShown((all) => checkSettingsOf(all, kind).enabled),
    intervalMinutes: useShown((all) => checkSettingsOf(all, kind).intervalMinutes),
    sleepOutsideWorkHours: useShown((all) => checkSettingsOf(all, kind).sleepOutsideWorkHours),
  }
  const name = CHECK_LABELS[kind]
  const now = useNow()
  const found = useSettingsShown().shows(GENERAL_ROWS[kind])
  const heldUntil = check?.waitsForLimits === true ? check.nextAt : null
  const change = (field: Partial<CheckSettings>): void => choose({ assistantSchedule: { checks: { [kind]: field } } })
  return (
    <div className="w-asst-set__check" data-testid={`settings-assistant-check-${kind}`} data-setting={GENERAL_ROWS[kind].label} hidden={!found}>
      <div className="w-asst-set__check-row">
        <span className="w-asst-set__check-name">{name}</span>
        <HeldSelect aria-label={`${name} interval`} value={String(settings.intervalMinutes)} options={withCurrent(INTERVALS, settings.intervalMinutes).map((minutes) => ({ value: String(minutes), label: intervalText(minutes) }))} onChange={(value) => change({ intervalMinutes: Number(value) })} />
        <label className="w-asst-set__inline">
          <SettingSwitch label={`${name} sleeps outside work hours`} checked={settings.sleepOutsideWorkHours} onChange={(next) => change({ sleepOutsideWorkHours: next })} />
          <span className="w-asst-set__muted">{settings.sleepOutsideWorkHours ? 'Sleeps outside work hours' : 'Keeps checking'}</span>
        </label>
        <SettingSwitch label={`${name} check`} checked={settings.enabled} onChange={(next) => change({ enabled: next })} />
      </div>
      {heldUntil !== null ? (
        <div className="w-asst-set__muted" role="status" data-testid={`settings-assistant-limits-${kind}`}>
          {limitsWaitLine({ kind, nextAt: heldUntil }, now)}
        </div>
      ) : null}
      {check !== undefined && check.failures > 0 ? (
        <div className="w-asst-set__failures" role="status" data-testid={`settings-assistant-failures-${kind}`}>
          <span>
            {failureLine(check)}
            {check.reason === null ? null : (
              <span className="w-asst-set__reason" data-testid={`settings-assistant-failure-reason-${kind}`}>
                Last failure: {check.reason}
              </span>
            )}
          </span>
          {/* A check the person turned off is not read on a click either. */}
          <button type="button" className="w-action" disabled={check.running || !settings.enabled} title={settings.enabled ? undefined : 'Turn the check on to run it'} onClick={() => void checkNow(kind)}>
            Check now
          </button>
        </div>
      ) : null}
      {jira === undefined ? null : <JiraSites {...jira} />}
    </div>
  )
}

function Problem({ problem }: { problem: string | undefined }): ReactElement | null {
  if (problem === undefined) return null
  return (
    <p role="alert" className="w-setting-row__description">
      Not saved: {problem}
    </p>
  )
}

function General({ view }: { view: AssistantSettingsView | null }): ReactElement {
  const { home, self } = use(PlaceContext)
  const on = useShown(assistantOn)
  const onSince = useShown(assistantOnSince)
  const chat = useShown(chatRightsOf)
  const hours = useShown(workHoursOf)
  // «today» or «yesterday» of «On since …» is read against the moment the section opened.
  const [openedAt] = useState(() => Date.now())
  const [problem, choose] = useChoose()
  const { whole, shows } = useSettingsShown()
  const switchLabel = `Assistant on ${home === null ? `this ${self}` : home.machine}`
  const status = !on ? 'Off. worfy runs no part of it: no wake, no check of a source.' : view?.running === false ? 'On, but it has not started: worfy could not read the events of the Projects.' : 'On. Only worfy’s own duties work until you turn a source on below.'
  return (
    <>
      <Held>
        <SettingRow row={GENERAL_ROWS.on} label={switchLabel} description={status} testId="settings-assistant-switch-row">
          <span className="w-asst-set__inline">
            {/* Turned on before ticket 25 kept the time: no line then. */}
            {onSince === null ? null : (
              <span className="w-asst-set__muted" data-testid="settings-assistant-on-since">
                {onSinceText(onSince, Math.max(openedAt, onSince))}
              </span>
            )}
            <SettingSwitch label={switchLabel} checked={on} onChange={(next) => choose({ assistant: { on: next } })} testId="settings-assistant-switch" />
          </span>
        </SettingRow>
        <SettingRow row={GENERAL_ROWS.chat} description={CHAT_RIGHTS_TEXT[chat]} testId="settings-assistant-chat">
          <HeldSelect aria-label={GENERAL_ROWS.chat.label} value={chat} options={CHAT_RIGHTS_OPTIONS} onChange={(value) => choose({ assistant: { chat: value } })} />
        </SettingRow>
        <WorkHoursRows hours={hours} choose={(next) => choose({ assistantSchedule: { workHours: next } })} />
        {shows(...CHECK_KINDS.map((kind) => GENERAL_ROWS[kind])) ? <div className="w-asst-set__group">Checks</div> : null}
        {whole ? <p className="w-asst-set__note">Each source is off until you turn it on. Slack and Jira are read through your claude.ai connectors.</p> : null}
        <div data-testid="settings-assistant-checks">
          {CHECK_KINDS.map((kind) => (
            <CheckRow key={kind} kind={kind} check={view?.checks.find((each) => each.kind === kind)} jira={kind === 'jira' ? view?.jira : undefined} choose={choose} />
          ))}
        </div>
      </Held>
      <Problem problem={problem} />
      <Notifications />
    </>
  )
}

/** What this Machine itself shows and says: its own settings on both Machines of a pair. */
function Notifications(): ReactElement {
  const inWindow = useAppSettings(inWindowOf)
  const systemNotices = useAppSettings(systemNoticesOf)
  const [problem, choose] = useChoose()
  const { shows } = useSettingsShown()
  return (
    <>
      {shows(GENERAL_ROWS.inWindow, GENERAL_ROWS.system) ? <div className="w-asst-set__group">Notifications</div> : null}
      <SettingRow row={GENERAL_ROWS.inWindow} testId="settings-assistant-in-window">
        <Select aria-label="In the window" value={inWindow} options={IN_WINDOW_OPTIONS} onChange={(value) => choose({ assistant: { inWindow: value } })} />
      </SettingRow>
      <SettingRow row={GENERAL_ROWS.system} testId="settings-assistant-system-notices">
        <span className="w-asst-set__inline">
          <span className="w-asst-set__muted">Urgent only, in work hours</span>
          <SettingSwitch label="System notifications" checked={systemNotices} onChange={(next) => choose({ assistant: { systemNotices: next } })} testId="settings-assistant-system-notices-switch" />
        </span>
      </SettingRow>
      <Problem problem={problem} />
    </>
  )
}

const COUNTER_LABELS = [
  ['shown', 'Shown'],
  ['accepted', 'Accepted'],
  ['declined', 'Dismissed'],
  ['ignored', 'Ignored'],
  ['liked', 'Liked'],
  ['disliked', 'Disliked'],
] as const

const THRESHOLDS = [5, 10, 15, 30, 60, 120, 240] as const

/**
 * The Projects a duty covers (ticket 25): All Projects, or the Projects of this Machine, and of the other one of a pair,
 * picked one by one — those of any other Linked machine are not here (ticket 18). Unpicking the last one goes back to All
 * Projects. None for a duty whose scope is not by Project (`projects: null`).
 */
function DutyProjects({ duty, projects }: { duty: SettingsDuty; projects: AssistantSettingsView['projects'] }): ReactElement | null {
  if (duty.projects === null || projects.length === 0) return null
  const all = duty.projects === 'all'
  const known = new Set(projects.map((project) => project.id))
  // A Project removed since it was picked is not offered again.
  const picked = all ? [] : (duty.projects as readonly string[]).filter((id) => known.has(id))
  const toggle = (id: string): void => {
    const next = picked.includes(id) ? picked.filter((each) => each !== id) : [...picked, id]
    void configureDuty(duty.id, { projects: next.length === 0 ? 'all' : next })
  }
  return (
    // The buttons keep their text on one line and wrap as a row; a long name ends in an ellipsis, read whole in the
    // tooltip (worfy-polish 159).
    <div className="w-asst-set__action w-asst-set__action--projects" data-testid={`settings-assistant-duty-projects-${duty.id}`}>
      <span className="w-asst-set__action-label">Projects</span>
      <span className="w-asst-set__chips" role="group" aria-label={`${duty.title}: Projects`}>
        <button type="button" className="w-asst-set__day w-asst-set__project" aria-pressed={all} onClick={() => (all ? undefined : void configureDuty(duty.id, { projects: 'all' }))}>
          All Projects
        </button>
        {projects.map((project) => (
          <button key={project.id} type="button" className="w-asst-set__day w-asst-set__project" title={project.name} aria-pressed={picked.includes(project.id)} onClick={() => toggle(project.id)}>
            {project.name}
          </button>
        ))}
      </span>
    </div>
  )
}

function DutyCard({ duty, projects }: { duty: SettingsDuty; projects: AssistantSettingsView['projects'] }): ReactElement {
  const { whole, shows } = useSettingsShown()
  const row = DUTY_ROWS[duty.id]
  return (
    <article className="w-asst-set__duty" data-setting={row?.label} hidden={!(whole || (row !== undefined && shows(row)))} data-paused={duty.paused === null ? undefined : ''} data-testid={`settings-assistant-duty-${duty.id}`}>
      <div className="w-asst-set__duty-head">
        <SettingSwitch label={duty.title} checked={duty.enabled} onChange={(next) => void configureDuty(duty.id, { enabled: next })} />
        <div className="w-asst-set__duty-name">
          <span>{duty.title}</span>
          {duty.projectName !== null ? <span className="w-asst-set__chip">Rule of {duty.projectName}</span> : null}
          <span className="w-asst-set__muted">{duty.sources.join(', ')}</span>
        </div>
        {duty.thresholdMinutes !== null ? (
          <HeldSelect
            aria-label={`${duty.title}: threshold`}
            value={String(duty.thresholdMinutes)}
            options={withCurrent(THRESHOLDS, duty.thresholdMinutes).map((minutes) => ({ value: String(minutes), label: `After ${minutes} min` }))}
            onChange={(value) => void configureDuty(duty.id, { thresholdMinutes: Number(value) })}
          />
        ) : null}
      </div>
      <DutyProjects duty={duty} projects={projects} />
      <div className="w-asst-set__counters">
        {COUNTER_LABELS.map(([counter, label]) => (
          <span key={counter}>
            {label} <b>{duty.counters[counter]}</b>
          </span>
        ))}
      </div>
      {duty.paused !== null ? (
        <div className="w-asst-set__paused" role="status">
          <span>
            Paused at {timeText(duty.paused.at)}: {duty.paused.by === 'ignored' ? 'its suggestions were ignored' : 'you disliked its items'} too many times in a row. Its items are not shown.
          </span>
          <button type="button" className="w-action" onClick={() => void resumeDuty(duty.id)}>
            Resume
          </button>
        </div>
      ) : null}
      {duty.actions.map((action) => (
        <div key={action.action} className="w-asst-set__action">
          <span className="w-asst-set__action-label">{ACTION_LABELS[action.action]}</span>
          <ToggleGroup
            className="w-asst-set__modes"
            aria-label={ACTION_LABELS[action.action]}
            value={action.mode}
            onValueChange={(mode: DutyActionMode | null) => {
              if (mode !== null && mode !== action.mode) void configureDuty(duty.id, { modes: { [action.action]: mode } })
            }}
          >
            {DUTY_ACTION_MODES.filter((mode) => action.allowed.includes(mode)).map((mode) => (
              <ToggleGroupItem key={mode} value={mode}>
                {MODE_LABELS[mode]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      ))}
    </article>
  )
}

function Duties({ view }: { view: AssistantSettingsView }): ReactElement {
  const { whole } = useSettingsShown()
  return (
    <>
      {whole ? <p className="w-asst-set__note">Each duty has a trigger, a scope, a mode for each of its actions and counters. A rule of one Project lives in that Project’s settings.</p> : null}
      <SettingRow row={PAUSE_AFTER}>
        <HeldSelect aria-label="Pause a duty after" value={String(view.pauseAfter)} options={withCurrent([3, 5, 10, 20], view.pauseAfter).map((count) => ({ value: String(count), label: `${count} in a row` }))} onChange={(value) => void setPauseAfter(Number(value))} />
      </SettingRow>
      {view.duties.map((duty) => (
        <DutyCard key={duty.id} duty={duty} projects={view.projects} />
      ))}
    </>
  )
}

function Usage({ view }: { view: AssistantSettingsView }): ReactElement {
  const [range, setRange] = useState<'day' | 'week'>('day')
  const limit = useShown(dailyWakeLimitOf)
  const found = useSettingsShown().shows(USAGE)
  const [problem, choose] = useChoose()
  const period: UsagePeriodView = view.usage[range]
  const rows: { label: string; detail: string; tokens: number }[] = [
    ...period.sources.map((source) => ({ label: `${CHECK_LABELS[source.source as CheckKind] ?? source.source} checks`, detail: `${source.calls} checks`, tokens: source.tokens })),
    { label: 'Wakes', detail: `${period.wakes.count} wakes`, tokens: period.wakes.total.tokens },
    { label: 'Conversation', detail: `${period.conversation.calls} messages`, tokens: period.conversation.tokens },
    { label: 'Summary', detail: `${period.summary.calls} requests`, tokens: period.summary.tokens },
  ]
  return (
    <>
      <div className="w-asst-set__usage" data-testid="settings-assistant-usage" data-setting={USAGE.label} hidden={!found}>
        <div className="w-asst-set__group w-asst-set__inline">
          Assistant’s usage
          <span className="w-asst-set__range" role="group" aria-label="Period">
            <button type="button" aria-pressed={range === 'day'} onClick={() => setRange('day')}>
              Today
            </button>
            <button type="button" aria-pressed={range === 'week'} onClick={() => setRange('week')}>
              This week
            </button>
          </span>
        </div>
        <div className="w-asst-set__stats">
          <div>
            <b>{tokensFine(period.total.tokens)}</b> tokens, every call counted
          </div>
          {view.usage.shares.map((share) => (
            <div key={share.window} data-testid="assistant-share" data-window={share.window} data-method={share.method}>
              <b>≈{share.share}%</b> of the {WINDOW_LABELS[share.window] ?? share.window} <span className="w-asst-set__chip">estimate</span>
              <span className="w-asst-set__muted">
                {' '}
                · the window is at {Math.round(share.utilization)} % · {share.method === 'ledger' ? 'by the Limits ledger' : 'from the Assistant’s own cost'}
              </span>
            </div>
          ))}
        </div>
        {rows.map((row) => (
          <div key={row.label} className="w-asst-set__bar">
            <span>
              {row.label} <span className="w-asst-set__muted">{row.detail}</span>
            </span>
            <span className="w-mono">{tokensFine(row.tokens)}</span>
          </div>
        ))}
        {range === 'day' && period.wakes.byWake.length > 0 ? (
          <div className="w-asst-set__wakes">
            {period.wakes.byWake.map((wake) => (
              <span key={wake.id}>
                {timeText(wake.at)} {wake.urgent ? 'urgent' : 'batched'} · {tokensFine(wake.tokens)}
              </span>
            ))}
          </div>
        ) : null}
        <p className="w-asst-set__note">Tokens are counted for every call: Assistant Sessions, each check of a source and each text of Summary. The shares of the Limits are estimates: worfy sees only the whole percentage of each window. The week’s share comes from the Limits ledger, which counts every response on this Machine, the terminal’s too; until the ledger has an estimate, and for the other windows, it is worked out from the Assistant’s own cost.</p>
      </div>
      <Held>
        <SettingRow row={WAKE_LIMIT} description={`Today: ${view.wakesToday} of ${limit}. Your own messages do not count. Ten updates of the text in Summary count as one wake for the text only; they never hold back a wake.`} testId="settings-assistant-wake-limit">
          <HeldSelect
            aria-label="Daily limit of automatic wakes"
            value={String(limit)}
            options={withCurrent([5, 10, 20, 30, 50, 100, DAILY_WAKE_LIMIT_BOUNDS.max], limit).map((count) => ({ value: String(count), label: `${count} a day` }))}
            onChange={(value) => choose({ assistant: { dailyWakeLimit: Number(value) } })}
          />
        </SettingRow>
      </Held>
      <Problem problem={problem} />
    </>
  )
}

function Memory({ view }: { view: AssistantSettingsView }): ReactElement {
  // Delete takes its rule away, and nothing brings it back: the next rule, not its Delete, has the focus, or without one the tab.
  useKeptFocus({ in: '.w-asst-set__rule', rows: '.w-asst-set__rule', or: () => document.querySelector<HTMLElement>('.w-asst-set__tabs [aria-selected="true"]') })
  if (view.rules.length === 0) return <p className="w-asst-set__note" data-setting={MEMORY.label}>No rules yet. A dislike on an item writes one here.</p>
  return (
    <>
      <p className="w-asst-set__note" data-setting={MEMORY.label}>Rules the Assistant wrote from your dislikes. It follows them; delete one and its items show again.</p>
      {view.rules.map((rule) => (
        <div key={rule.id} className="w-asst-set__rule" data-testid="settings-assistant-rule">
          <span>{rule.text}</span>
          <button type="button" className="w-action" onClick={() => void forgetRule(rule.id)}>
            Delete
          </button>
        </div>
      ))}
    </>
  )
}

export default function AssistantSection() {
  const view = useAssistantSettings()
  const pair = useAssistantPair()
  const [tab, setTab] = useState<SettingsTab>('general')
  // A search leaves the tabs with something found, and goes to the first of them when the one on screen has nothing.
  const { shows } = useSettingsShown()
  const tabs = TABS.filter((each) => shows(...TAB_ROWS[each.tab]))
  const first = tabs[0]?.tab
  if (first !== undefined && !tabs.some((each) => each.tab === tab)) setTab(first)
  // The settings of the home come over the link; the pair is known at once, and until they are here nothing of this
  // Machine's own is shown in their place.
  const away = view?.home ?? (pair?.pair?.here === false ? { machine: pair.pair.machine.name, choice: undefined, reason: undefined } : undefined)
  const home: Home | null = away?.choice === undefined ? null : { machine: away.machine, choice: away.choice }
  // Until main says whose Assistant it is, the switch here could be one that turns itself back.
  const place: Place = { self: pair?.self ?? 'Mac', home, held: home !== null || pair === undefined }
  return (
    <>
      <AssistantHomeRow view={pair ?? null} />
      <div hidden={first === undefined}>
        {away === undefined ? null : (
          <p className="w-asst-set__note w-asst-set__note--home" role="status" data-testid="settings-assistant-home-note">
            {home !== null ? `Change these on ${home.machine}` : away.reason === undefined ? <SpinnerWords>{`Reading the settings of ${away.machine}…`}</SpinnerWords> : `The settings of ${away.machine} cannot be shown now: ${away.reason}`}
          </p>
        )}
        {away !== undefined && home === null ? (
          <Notifications />
        ) : (
          <PlaceContext value={place}>
            <Tabs value={tab} onValueChange={setTab} className="w-asst-set">
              <TabList className="w-asst-set__tabs" aria-label="Assistant settings">
                {tabs.map((each) => (
                  <Tab key={each.tab} value={each.tab}>
                    {each.label}
                  </Tab>
                ))}
              </TabList>
              <TabPanel value="general">
                <General view={view} />
              </TabPanel>
              <TabPanel value="duties">
                {view === null ? null : (
                  <Held>
                    <Duties view={view} />
                  </Held>
                )}
              </TabPanel>
              <TabPanel value="usage">{view === null ? null : <Usage view={view} />}</TabPanel>
              <TabPanel value="memory">
                {view === null ? null : (
                  <Held>
                    <Memory view={view} />
                  </Held>
                )}
              </TabPanel>
            </Tabs>
          </PlaceContext>
        )}
      </div>
    </>
  )
}

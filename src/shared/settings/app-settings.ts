// The app settings of one Machine: what the window looks like on this machine's screens, kept in
// app-settings.json in worfy's data folder (src/main/settings/store.ts; ADR-0005) and shared by every
// window of the Machine through the `appSettings` IPC domain (src/shared/ipc/app-settings.ts).
// The schema holds every field the interface settings need at once, so the features that use them
// add no field here:
// - `interfaceScale` — the zoom of the whole window, 0.8–1.5 by steps of 0.1;
// - `sidebar.collapsed` — what is folded, by key: the «Older» group of the Epics section, one key per
//   Project (`EpicsOlder-<hash of the Project id>`, worfy-polish ticket 98), and the Getting started
//   panel (`GettingStartedSection`, getting-started/store.ts). Sidebar sections themselves no longer
//   collapse — the sidebar shows one at a time (worfy-polish ticket 94) — so the keys of section ids
//   an older version wrote stay in the file and are not read;
// - `sidebar.visible` — whether the sidebar is open, apart for the normal view and the focus mode; `false`
//   leaves its rail in the normal view and nothing of it in focus mode (worfy-polish ticket 554);
// - `sidebar.width` — how wide the sidebar is, in CSS pixels, once the person dragged its edge
//   (worfy-polish ticket 158); absent — SIDEBAR_WIDTH_DEFAULT. One width for the normal view and focus
//   mode. CSS pixels, because main zooms the whole window by the interface scale: a width kept in
//   them grows with the scale as the default 264 px always did, and nothing multiplies it again;
// - `autoCompactWindow` — the autocompact window of a Session in tokens (worfy-polish ticket 24):
//   `orchestrator` for a Project's Orchestrator, Autopilot's included, and its Subagents;
//   `other` for every other Session of worfy. null — "Claude Code default": worfy passes nothing,
//   the user's settings.json and Claude Code decide. Main reads it at every start of a Session's
//   Claude Code (src/main/agent/app-registry.ts); a running process keeps the window it started with;
// - `autoCompactWindowChosen` — which of the two windows the person chose in Settings (worfy-polish
//   ticket 29). A window not chosen is worfy's default and gives way to `autoCompactWindow` of the
//   user's ~/.claude/settings.json (autoCompactWindowSource). A window off worfy's default counts as
//   chosen with or without the mark, so a file written before the mark existed keeps its choices; the
//   mark is what tells "Custom" at the default value from the default itself. Absent while neither is
//   chosen;
// - `memoryIndicator` — whether the toolbar shows how much memory worfy's own processes use
//   (worfy-ui ticket 20); on by default. Main samples the memory only while it is on
//   (src/main/diagnostics/memory.ts);
// - `insights` — "Send daily reports" of Settings → Diagnostics (worfy-insights ticket 05): whether worfy counts its own
//   errors and sends them to its developer once a day; on by default, and without effect while worfy has no address to send
//   them to (src/main/insights/address.ts);
// - `sessionArchive` — the automatic archive of finished Sessions (worfy-canvas ticket 08,
//   ADR-0076, point 7): `after` — how long a finished Session stays on the Canvas, «Never» turning
//   the timer off; `ticketDone` — also archive a finished Session of a done Ticket. The field holds
//   only what the person chose in Settings → Canvas; sessionArchiveOf() fills the rest with
//   SESSION_ARCHIVE_DEFAULTS, so a choice outlives a later change of the defaults. Main reads it at
//   every run of the archive (src/main/layout/archive.ts);
// - `epicsOlderAfter` — how long an Epic of the sidebar's Epics section goes without work before it
//   moves into the folded «Older» group (worfy-polish ticket 98): Never, 3, 7 or 30 days. Absent
//   while the person has not chosen in Settings → General; epicsOlderAfterOf() gives 7 days then;
// - `browserSleep` — when a Live Browser goes to sleep (worfy-browser ticket 05, ADR-0078 items 6
//   and 7): `maxLive` — how many Browsers of this Machine are Live at once; `offscreenSeconds` — how
//   long a Browser no screen shows at a readable zoom stays Live; `idleMinutes` — how long one
//   without the focus and without a Session's call stays Live; `zoom` — the zoom of the Canvas below
//   which a page counts as unreadable. Like `sessionArchive`, it holds only what the person chose in
//   Settings → Browser; browserSleepOf() fills the rest with BROWSER_SLEEP_DEFAULTS. Main reads it at
//   every check of the sleep rules (src/main/browser/live.ts);
// - `autopilotBudget` — the budget of the Limits for Autopilot (worfy-throughput ticket 41,
//   src/shared/autopilot/budget.ts): `enabled` — whether a run starts no Wave once today's share of
//   the week is used; `reservePercent` — the share of the week kept for the person's own work. Like
//   `sessionArchive`, it holds only what the person chose in Settings → Autopilot (off by default);
//   autopilotBudgetOf() fills the rest with AUTOPILOT_BUDGET_DEFAULTS. Main reads it before every
//   Wave of a run (src/main/ipc/autopilot.ts);
// - `autopilotRun` — the default Run mode and the Start window (worfy-resource-planner ticket 04,
//   src/shared/autopilot/run-mode.ts): `mode` — Fastest, Budget-aware or Start window; `windowFrom`
//   and `windowTo` — the whole local hours the window starts and ends at, never the same. Like
//   `autopilotBudget`, it holds only what the person chose in Settings → Autopilot; autopilotRunOf()
//   fills the rest: the window 23:00–07:00, and while no mode is chosen, Budget-aware with the budget
//   on and Fastest with it off, so a Run goes as it did before the modes;
// - `scheduleLimits` — the thresholds of the Limits a scheduled run starts under (worfy-schedules ticket 04), percent of
//   a window: `fiveHour`, and `week`, null while it is off. Like `autopilotBudget`, it holds only what the person chose
//   in Settings → Schedules; scheduleThresholdsOf() fills the rest: 80 %, and the week off. Main reads it before every
//   run (src/main/schedules/limits.ts);
// - `guideLanguage` — the language the worfy Guide is read in, EN or RU (worfy-guide ticket 03,
//   ADR-0090): set by the switch in the Guide's header; absent while the person has not chosen, and
//   the Guide follows the system language (src/renderer/guide/language.ts). The rest of the window
//   stays English;
// - `autoApproval` — the Auto-approval mode of each Project, by Project id (worfy-auto-approve ticket
//   06; `all`: worfy-polish ticket 497): `shadow`, `on` or `all`; a Project with no entry is `off`. Set only by the switch under the
//   Orchestrator's input field, through the `autoApproval` IPC domain (src/shared/ipc/auto-approve.ts),
//   never by `appSettings.set`: the patch has no such field. It lives here and not in the Profile, which
//   an agent can rewrite with a plain command (spec of the Epic, "security", item 5). Main reads it
//   with autoApprovalMode() of src/main/settings/store.ts;
// - `autoContinue` — the Projects with Auto-continue on, by Project id (worfy-retry ticket 02): `true`;
//   a Project with no entry is off. Set only by the Auto-continue item of the Orchestrator's Modes menu,
//   through the `autoContinue` IPC domain (src/shared/ipc/auto-continue.ts), never by `appSettings.set`.
//   Main reads it with autoContinueOn() of src/main/settings/store.ts;
// - `assistantSchedule` — the work hours and the checks of sources of the Assistant (worfy-assistant
//   ticket 04, src/shared/assistant/schedule/settings.ts); absent while nothing is chosen;
// - `assistant` — whether the Assistant runs on this Machine and since when, the daily limit of its automatic
//   wakes and how it may notify (worfy-assistant tickets 15 and 25, src/shared/assistant/settings.ts); absent
//   while nothing is chosen: off;
// - `viewButtons` — which View button sits in which zone of the window, header, rail or footer, and in
//   what order (worfy-layout ticket 02, src/shared/layout/view-buttons.ts); absent while the person has
//   moved none, and again after Reset layout: the default layout;
// - `backgroundWhileScheduled` and `startAtSignIn` — the two switches of Settings → General on Windows (worfy-schedules
//   ticket 11, src/main/schedules/tray.ts): keep worfy in the tray once its last window closes while a Schedule is Active,
//   and the login item; absent while not chosen: off (backgroundWhileScheduledOf, startAtSignInOf);
// - `projectPanel` — the Project panel beside the Orchestrator's conversation (worfy-project-panel ticket 03,
//   ADR-0119 point 5): `width`, in CSS pixels as `sidebar.width`, once the person dragged its left edge, and
//   `collapsed`, once the person folded it into its strip; absent while neither is chosen: 320 px, unfolded
//   (projectPanelOf). The window may show it narrower or as a strip (src/renderer/project-panel/place.ts);
// - `openOn` — «Open worfy on» of Settings → General (worfy-project-panel ticket 11, Q49): the view a window starts
//   on, the Orchestrator's conversation or the Canvas; absent while not chosen: the Orchestrator (openOnOf). A change
//   of Project never changes the view (src/renderer/session/navigation.ts);
// - `revision` — grows with every write, so a renderer keeps the newest of the states it hears.
import { z } from 'zod'
import { assistantScheduleChoiceSchema } from '../assistant/schedule/settings'
import { assistantChoiceSchema, assistantStateSchema } from '../assistant/settings'
import { DEFAULT_START_WINDOW, RUN_MODES, type RunMode, type StartWindow } from '../autopilot/run-mode'
import { defaultViewButtons, viewButtonsPatchSchema, viewButtonsSchema, type ViewButtons } from '../layout/view-buttons'
import { PROJECT_ID_HASH_LENGTH, PROJECT_ID_HASH_SUFFIX } from '../projects/project-id'
import { scheduleLimitsSchema } from '../schedules/schedule'

/** The languages of the worfy Guide (ADR-0090): English, the main one, and Russian. */
export const GUIDE_LANGUAGES = ['en', 'ru'] as const
export const guideLanguageSchema = z.enum(GUIDE_LANGUAGES)
export type GuideLanguage = z.output<typeof guideLanguageSchema>

export const INTERFACE_SCALE_MIN = 0.8
export const INTERFACE_SCALE_MAX = 1.5
/** The step of the scale: a tenth (clampScale counts in tenths). */
export const INTERFACE_SCALE_STEP = 0.1
export const INTERFACE_SCALE_DEFAULT = 1

/**
 * Brings a scale into INTERFACE_SCALE_MIN–INTERFACE_SCALE_MAX, rounded to the nearest step:
 * 3 → 1.5, 0.83 → 0.8, 1.25 → 1.3. A value that is not a number becomes the default.
 */
export function clampScale(value: number): number {
  if (Number.isNaN(value)) return INTERFACE_SCALE_DEFAULT
  const bounded = Math.min(INTERFACE_SCALE_MAX, Math.max(INTERFACE_SCALE_MIN, value))
  // Counted in whole tenths, so the result carries no binary tail (0.7 + 0.2 is 0.8999999999999999).
  // Multiplied rather than divided by the step: 1.15 / 0.1 is 11.499999999999998, 1.15 * 10 is 11.5.
  return Math.round(bounded * 10) / 10
}

/** The bounds of the autocompact window Claude Code takes (Settings.autoCompactWindow of the SDK), in tokens. */
export const AUTO_COMPACT_WINDOW_MIN = 100_000
export const AUTO_COMPACT_WINDOW_MAX = 1_000_000
/** The step of the window in Settings: 10K. */
export const AUTO_COMPACT_WINDOW_STEP = 10_000
/**
 * The windows of a Machine that never changed them (decision of the owner, 2026-10-15): 400K for
 * the Orchestrator, which suits both it and the implementers that inherit it; 500K for the others.
 */
export const AUTO_COMPACT_WINDOW_DEFAULTS: Readonly<{ orchestrator: number; other: number }> = Object.freeze({ orchestrator: 400_000, other: 500_000 })

/**
 * Brings a window into AUTO_COMPACT_WINDOW_MIN–AUTO_COMPACT_WINDOW_MAX, rounded to the nearest
 * step: 95 000 → 100 000, 404 999 → 400 000, 2 000 000 → 1 000 000. null stays null ("Claude Code
 * default"); a value that is not a finite number becomes null too.
 */
export function clampAutoCompactWindow(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null
  const bounded = Math.min(AUTO_COMPACT_WINDOW_MAX, Math.max(AUTO_COMPACT_WINDOW_MIN, value))
  return Math.round(bounded / AUTO_COMPACT_WINDOW_STEP) * AUTO_COMPACT_WINDOW_STEP
}

/** Which window: a Project's Orchestrator, or any other Session. */
export type AutoCompactRole = 'orchestrator' | 'other'

/** In a change, takes a window back to worfy's default, not chosen: settings.json wins over it again. */
export const AUTO_COMPACT_WINDOW_WORFY_DEFAULT = 'worfy-default'

/** A window in tokens within the bounds and on a step, or null for "Claude Code default". */
export const autoCompactWindowSchema = z
  .number()
  .int()
  .min(AUTO_COMPACT_WINDOW_MIN)
  .max(AUTO_COMPACT_WINDOW_MAX)
  .multipleOf(AUTO_COMPACT_WINDOW_STEP)
  .nullable()

/**
 * A sidebar section id: a file name without the extension (`MachinesSection`). The pattern also
 * keeps keys such as `__proto__` out of the record a change is merged into.
 */
export const sectionIdSchema = z.string().regex(/^[A-Za-z0-9][\w-]{0,99}$/, 'a section id is a file name without the extension')

export const sidebarVisibilitySchema = z.object({
  /** The sidebar in the normal view: open, or collapsed to its rail. */
  normal: z.boolean(),
  /** The sidebar in the focus mode: open, or hidden whole. */
  focus: z.boolean(),
})

/** How long a finished Session stays on the Canvas before the automatic archive takes it; `never` — the timer is off. */
export const SESSION_ARCHIVE_AFTER = ['never', '6h', '24h', '3d', '7d'] as const
export const sessionArchiveAfterSchema = z.enum(SESSION_ARCHIVE_AFTER)
export type SessionArchiveAfter = z.output<typeof sessionArchiveAfterSchema>

/** What the person chose in Settings → Canvas: each field only once chosen. */
export const sessionArchiveChoiceSchema = z.object({ after: sessionArchiveAfterSchema.optional(), ticketDone: z.boolean().optional() })
export type SessionArchiveChoice = z.output<typeof sessionArchiveChoiceSchema>

/** The archive settings in force: the person's choice, else the default. */
export type SessionArchive = { [K in keyof SessionArchiveChoice]-?: NonNullable<SessionArchiveChoice[K]> }

/**
 * The archive of a Machine whose person chose nothing: 24 h, and a done Ticket's Sessions too
 * (ADR-0076, points 7 and 10). It was «Never» until the toast with Undo came (worfy-canvas ticket
 * 10); a person who chose «Never» then keeps it.
 */
export const SESSION_ARCHIVE_DEFAULTS: Readonly<SessionArchive> = Object.freeze({ after: '24h', ticketDone: true })

/**
 * How long an Epic of the sidebar goes without work before it moves into the folded «Older» group
 * (worfy-polish ticket 98); `never` — every Epic stays in the list. Modelled on SESSION_ARCHIVE_AFTER.
 */
export const EPICS_OLDER_AFTER = ['never', '3d', '7d', '30d'] as const
export const epicsOlderAfterSchema = z.enum(EPICS_OLDER_AFTER)
export type EpicsOlderAfter = z.output<typeof epicsOlderAfterSchema>

/** The threshold of a Machine whose person chose nothing: 7 days (the owner's decision of 2026-11-10). */
export const EPICS_OLDER_AFTER_DEFAULT: EpicsOlderAfter = '7d'

/** The bounds of each Browser sleep setting; a value outside them is refused in a change and read as not chosen from the file. */
export const BROWSER_SLEEP_BOUNDS = Object.freeze({
  maxLive: Object.freeze({ min: 1, max: 10 }),
  offscreenSeconds: Object.freeze({ min: 1, max: 3600 }),
  idleMinutes: Object.freeze({ min: 1, max: 240 }),
  zoom: Object.freeze({ min: 0.1, max: 1 }),
})

/** What the person chose in Settings → Browser: each field only once chosen. */
export const browserSleepChoiceSchema = z.object({
  maxLive: z.number().int().min(BROWSER_SLEEP_BOUNDS.maxLive.min).max(BROWSER_SLEEP_BOUNDS.maxLive.max).optional(),
  offscreenSeconds: z.number().int().min(BROWSER_SLEEP_BOUNDS.offscreenSeconds.min).max(BROWSER_SLEEP_BOUNDS.offscreenSeconds.max).optional(),
  idleMinutes: z.number().int().min(BROWSER_SLEEP_BOUNDS.idleMinutes.min).max(BROWSER_SLEEP_BOUNDS.idleMinutes.max).optional(),
  zoom: z.number().min(BROWSER_SLEEP_BOUNDS.zoom.min).max(BROWSER_SLEEP_BOUNDS.zoom.max).optional(),
})
export type BrowserSleepChoice = z.output<typeof browserSleepChoiceSchema>

/** The sleep settings in force: the person's choice, else the default. */
export type BrowserSleep = { [K in keyof BrowserSleepChoice]-?: NonNullable<BrowserSleepChoice[K]> }

/**
 * The sleep of a Machine whose person chose nothing (ADR-0078 items 6 and 7): 3 Live Browsers, 30 s
 * off every screen, 5 min without the focus and without a Session's call, and zoom 0.4 — the zoom
 * from which a Card shows its live page (LIVE_ZOOM_MIN, src/renderer/canvas/nodes/CardNode.tsx; the
 * owner's answer of 2026-10-21 to question 1 of worfy-browser ticket 05).
 */
export const BROWSER_SLEEP_DEFAULTS: Readonly<BrowserSleep> = Object.freeze({ maxLive: 3, offscreenSeconds: 30, idleMinutes: 5, zoom: 0.4 })

/** The bounds of the reserve of the week, in percent. */
export const AUTOPILOT_RESERVE_BOUNDS = Object.freeze({ min: 0, max: 50 })

/** What the person chose in Settings → Autopilot: each field only once chosen. */
export const autopilotBudgetChoiceSchema = z.object({
  enabled: z.boolean().optional(),
  reservePercent: z.number().int().min(AUTOPILOT_RESERVE_BOUNDS.min).max(AUTOPILOT_RESERVE_BOUNDS.max).optional(),
})
export type AutopilotBudgetChoice = z.output<typeof autopilotBudgetChoiceSchema>

/** The budget settings in force: the person's choice, else the default. */
export type AutopilotBudgetSettings = { [K in keyof AutopilotBudgetChoice]-?: NonNullable<AutopilotBudgetChoice[K]> }

/**
 * The budget of a Machine whose person chose nothing: off, with 15 % of the week to keep for work by
 * hand once turned on (the owner's answer of 2026-10-28 to Q-L5 of the worfy-throughput spec gives
 * the 15 %; it does not ask for the budget on by default, and the owner's rule is the full mode by
 * default, the saving one by choice).
 */
export const AUTOPILOT_BUDGET_DEFAULTS: Readonly<AutopilotBudgetSettings> = Object.freeze({ enabled: false, reservePercent: 15 })

/** An edge of the Start window: a whole local hour, 0–23. */
export const startWindowHourSchema = z.number().int().min(0).max(23)

/** What the person chose in Settings → Autopilot for the Run: each field only once chosen. */
export const autopilotRunChoiceSchema = z.object({
  mode: z.enum(RUN_MODES).optional(),
  windowFrom: startWindowHourSchema.optional(),
  windowTo: startWindowHourSchema.optional(),
})
export type AutopilotRunChoice = z.output<typeof autopilotRunChoiceSchema>

/** Why a Start window is refused: it would start and end at the same hour. */
export const START_WINDOW_SAME_HOURS = 'the Start window cannot start and end at the same hour'

/** The Start window a choice gives: each edge chosen, else its default. */
export function startWindowOf(choice: AutopilotRunChoice | undefined): StartWindow {
  return { from: choice?.windowFrom ?? DEFAULT_START_WINDOW.from, to: choice?.windowTo ?? DEFAULT_START_WINDOW.to }
}

/** Whether the window a choice gives has two different edges. */
export function startWindowValid(choice: AutopilotRunChoice | undefined): boolean {
  const window = startWindowOf(choice)
  return window.from !== window.to
}

/** The Run settings in force: the default mode and the Start window. */
export interface AutopilotRunSettings {
  mode: RunMode
  window: StartWindow
}

/** The thresholds of a Schedule's own (src/shared/schedules/schedule.ts): those of Settings have the same two. */
const thresholdsSchema = scheduleLimitsSchema.options[1]
/** The thresholds a scheduled run starts under, percent of a window; `week` is null while it is off. */
export type ScheduleThresholds = z.output<typeof thresholdsSchema>

/** What the person chose in Settings → Schedules: each field only once chosen; `week` null is chosen too: off. */
export const scheduleThresholdsChoiceSchema = thresholdsSchema.partial()

/** The thresholds of a Machine whose person chose nothing (owner's decision Q18 of the worfy-schedules spec). */
export const SCHEDULE_THRESHOLD_DEFAULTS: Readonly<ScheduleThresholds> = Object.freeze({ fiveHour: 80, week: null })

/**
 * The positions of the Auto-approval switch: Off, Shadow, On (Q1 of the worfy-auto-approve spec) and All (worfy-polish
 * ticket 497, ADR-0098, Amendment 2026-12-26). The first three act in a Session without a person; All answers "yes" to
 * every permission request of every Session of the Project.
 */
export const AUTO_APPROVAL_MODES = ['off', 'shadow', 'on', 'all'] as const
export const autoApprovalModeSchema = z.enum(AUTO_APPROVAL_MODES)
export type AutoApprovalMode = z.output<typeof autoApprovalModeSchema>

/**
 * A Project id as a key of `autoApproval`: `<folder name>-<8 hex>` (projectId() of
 * src/main/projects/store.ts, by the one pattern of src/shared/projects/project-id.ts). The hash at the
 * end also keeps keys such as `__proto__` out.
 */
export const autoApprovalProjectIdSchema = z
  .string()
  .max(300)
  .refine((id) => PROJECT_ID_HASH_SUFFIX.test(id) && id.length > PROJECT_ID_HASH_LENGTH + 1, 'a Project id ends with its path hash')

/** The modes of the Projects that are not Off, by Project id. */
export const autoApprovalSchema = z.record(autoApprovalProjectIdSchema, autoApprovalModeSchema)

/** The Projects with Auto-continue on, by Project id (the same keys as `autoApproval`); off is no entry. */
export const autoContinueSchema = z.record(autoApprovalProjectIdSchema, z.literal(true))

/**
 * The share of a Product Session's screen the Mind map takes, left of the divider (worfy-product-session
 * ticket 07): 60 / 40 until the person drags the divider, and again after a double click on it.
 */
export const PRODUCT_SESSION_SPLIT_DEFAULT = 0.6
/** The smallest share either side of the divider keeps: MIN_SHARE of Focus mode (src/renderer/focus/split-tree.ts). */
export const PRODUCT_SESSION_SPLIT_MIN = 0.1
export const productSessionSplitSchema = z.number().min(PRODUCT_SESSION_SPLIT_MIN).max(1 - PRODUCT_SESSION_SPLIT_MIN)
/**
 * What the person chose for a Product Session; a field not chosen is absent. `liveSummary`: the narrator's
 * short lines while the advisor works (worfy-product-session ticket 32), on unless set off (liveSummaryOf).
 */
export const productSessionChoiceSchema = z.object({ split: productSessionSplitSchema.optional(), liveSummary: z.boolean().optional() })

/** The width of the sidebar until the person drags its edge, and again after a double click on it: `--sidebar-width` of theme/tokens.css. */
export const SIDEBAR_WIDTH_DEFAULT = 264
/** The narrowest sidebar: the rail (48 px) and a panel where a section's rows still read. */
export const SIDEBAR_WIDTH_MIN = 220
/** The widest sidebar, whatever the window; the renderer also keeps SIDEBAR_CANVAS_ROOM for the Canvas. */
export const SIDEBAR_WIDTH_MAX = 640
/** What a wide sidebar leaves the rest of the window at the least, in CSS pixels (src/renderer/shell/sidebar-width.ts). */
export const SIDEBAR_CANVAS_ROOM = 480
export const sidebarWidthSchema = z.number().int().min(SIDEBAR_WIDTH_MIN).max(SIDEBAR_WIDTH_MAX)

/** A width brought into SIDEBAR_WIDTH_MIN … SIDEBAR_WIDTH_MAX, in whole pixels; a number that is none (NaN) is the default. */
export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT
  return Math.min(Math.max(Math.round(width), SIDEBAR_WIDTH_MIN), SIDEBAR_WIDTH_MAX)
}

/**
 * The width of the Project panel until the person drags its left edge, and again after a double click on it: 320 px,
 * its narrowest, not the 400 px first planned (ADR-0119, Amendment 2026-12-04). The window the app opens in is 1280 ×
 * 800 outside: 1280 px inside on macOS, 1264 px on Windows (its frame takes 16). With the sidebar at its default 264 px
 * the Orchestrator's conversation keeps 696 and 680 px, and its input bar keeps Send on the pickers' line, which takes
 * 672 px on macOS and holds at 676 px on Windows (test/e2e/session-controls.spec.ts). A file with no width takes this
 * one; a width the person dragged to stays as saved.
 */
export const PROJECT_PANEL_WIDTH_DEFAULT = 320
/** The narrowest Project panel; short of room below it, the window folds it into its strip. */
export const PROJECT_PANEL_WIDTH_MIN = 320
/** The widest Project panel, whatever the window. */
export const PROJECT_PANEL_WIDTH_MAX = 640
export const projectPanelWidthSchema = z.number().int().min(PROJECT_PANEL_WIDTH_MIN).max(PROJECT_PANEL_WIDTH_MAX)

/** A width brought into PROJECT_PANEL_WIDTH_MIN … PROJECT_PANEL_WIDTH_MAX, in whole pixels; a number that is none (NaN) is the default. */
export function clampProjectPanelWidth(width: number): number {
  if (!Number.isFinite(width)) return PROJECT_PANEL_WIDTH_DEFAULT
  return Math.min(Math.max(Math.round(width), PROJECT_PANEL_WIDTH_MIN), PROJECT_PANEL_WIDTH_MAX)
}

/** What the person chose for the Project panel; a field not chosen is absent. */
export const projectPanelChoiceSchema = z.object({ width: projectPanelWidthSchema.optional(), collapsed: z.boolean().optional() })

/** The views a window may start on (worfy-project-panel ticket 11): the Orchestrator's conversation, or the Canvas. */
export const OPEN_ON = ['orchestrator', 'canvas'] as const
export const openOnSchema = z.enum(OPEN_ON)
export type OpenOn = z.output<typeof openOnSchema>

/** The start view of a Machine whose person chose none: the Orchestrator's conversation (Q49 of the spec). */
export const OPEN_ON_DEFAULT: OpenOn = 'orchestrator'

export const appSettingsSchema = z.object({
  interfaceScale: z.number().min(INTERFACE_SCALE_MIN).max(INTERFACE_SCALE_MAX),
  sidebar: z.object({
    /** Collapsed (true) or expanded (false), by section id; no key — the section's own default. */
    collapsed: z.record(sectionIdSchema, z.boolean()),
    visible: sidebarVisibilitySchema,
    /** The width the person dragged the sidebar to, in CSS pixels; absent — SIDEBAR_WIDTH_DEFAULT (see sidebarWidthOf). */
    width: sidebarWidthSchema.optional(),
  }),
  autoCompactWindow: z.object({
    /** A Project's Orchestrator, attended or under Autopilot; its Subagents inherit the window. */
    orchestrator: autoCompactWindowSchema,
    /** Every other Session of worfy: those opened on the Canvas. */
    other: autoCompactWindowSchema,
  }),
  /** Which window the person chose; absent while neither is (see autoCompactWindowChosen). */
  autoCompactWindowChosen: z.object({ orchestrator: z.boolean(), other: z.boolean() }).optional(),
  /** Whether the toolbar shows worfy's own memory. */
  memoryIndicator: z.boolean(),
  /** "Send daily reports"; absent reads as on (see insightsOf). */
  insights: z.boolean().optional(),
  /**
   * "Update automatically": a new Available update is built in the background (worfy-update ticket
   * 03). The store always writes it, on by default; absent (a state made by hand) reads as on, see
   * autoUpdateOf.
   */
  autoUpdate: z.boolean().optional(),
  /**
   * "Install updates at a Wave boundary" (worfy-dev-speed ticket 07): a built Update asks the Orchestrators to finish
   * their Wave and start no new one, then worfy restarts into it once nothing works, without a press
   * (src/main/update/wave-boundary.ts). Turning it on is the owner's consent to that restart. Absent reads as off,
   * see installAtWaveBoundaryOf.
   */
  installAtWaveBoundary: z.boolean().optional(),
  /** The archive settings the person chose; absent while none is (see sessionArchiveOf). */
  sessionArchive: sessionArchiveChoiceSchema.optional(),
  /** When a sidebar Epic without work moves into «Older»; absent while not chosen (see epicsOlderAfterOf). */
  epicsOlderAfter: epicsOlderAfterSchema.optional(),
  /** The Browser sleep settings the person chose; absent while none is (see browserSleepOf). */
  browserSleep: browserSleepChoiceSchema.optional(),
  /** The Autopilot budget settings the person chose; absent while none is (see autopilotBudgetOf). */
  autopilotBudget: autopilotBudgetChoiceSchema.optional(),
  /** The default Run mode and the Start window the person chose; absent while none is (see autopilotRunOf). */
  autopilotRun: autopilotRunChoiceSchema.refine(startWindowValid, START_WINDOW_SAME_HOURS).optional(),
  /** The Limits thresholds of scheduled runs the person chose; absent while none is (see scheduleThresholdsOf). */
  scheduleLimits: scheduleThresholdsChoiceSchema.optional(),
  /** The language the person chose in the Guide; absent while none is (the system's language then). */
  guideLanguage: guideLanguageSchema.optional(),
  /** The Auto-approval mode by Project id; absent while every Project is Off (see autoApprovalOf). */
  autoApproval: autoApprovalSchema.optional(),
  /** The Projects with Auto-continue on; absent while it is off everywhere (see autoContinueOf). */
  autoContinue: autoContinueSchema.optional(),
  /** The Assistant's work hours and checks (worfy-assistant ticket 04); absent while nothing is chosen (see checkSettingsOf). */
  assistantSchedule: assistantScheduleChoiceSchema.optional(),
  /** Whether the Assistant runs and since when, its daily limit of wakes and its notifications (worfy-assistant tickets 15 and 25); absent while nothing is chosen: off (see assistantOn). */
  assistant: assistantStateSchema.optional(),
  /** The Product Session screen the person chose; absent while nothing is (see productSessionSplitOf). */
  productSession: productSessionChoiceSchema.optional(),
  /** Notifications of the PR inbox (worfy-pr-inbox ticket 07); absent while not chosen: on (see prInboxNotifyOf). */
  prInboxNotify: z.boolean().optional(),
  /** The morning digest of the PR inbox; absent while not chosen: on (see prInboxDigestOf). */
  prInboxDigest: z.boolean().optional(),
  /** The View button layout the person made (worfy-layout ticket 02); absent while none is: the default (see viewButtonsOf). */
  viewButtons: viewButtonsSchema.optional(),
  /** Windows: keep running in the tray while Schedules are active (worfy-schedules ticket 11); absent: off. */
  backgroundWhileScheduled: z.boolean().optional(),
  /** Windows: start worfy when the person signs in (worfy-schedules ticket 11); absent: off. */
  startAtSignIn: z.boolean().optional(),
  /** The width and the fold of the Project panel the person chose (worfy-project-panel ticket 03); absent while none is (see projectPanelOf). */
  projectPanel: projectPanelChoiceSchema.optional(),
  /** «Open worfy on» (worfy-project-panel ticket 11); absent while not chosen (see openOnOf). */
  openOn: openOnSchema.optional(),
  revision: z.number().int().nonnegative(),
})
export type AppSettings = z.output<typeof appSettingsSchema>

/**
 * A change in parts: only the fields given change. `collapsed` and `visible` merge by key, so a
 * change to one section leaves the others as they are; so do the two windows of
 * `autoCompactWindow`. `interfaceScale` may be any number; the store brings it into range with
 * clampScale, and a window with clampAutoCompactWindow. A window given — a number or null — is the
 * person's choice; AUTO_COMPACT_WINDOW_WORFY_DEFAULT takes it back to worfy's default, not chosen.
 */
export const appSettingsPatchSchema = z.object({
  interfaceScale: z.number().optional(),
  sidebar: z
    .object({
      collapsed: z.record(sectionIdSchema, z.boolean()).optional(),
      visible: sidebarVisibilitySchema.partial().optional(),
      /** Any width: the store brings it into range with clampSidebarWidth. null takes it back to the default: the field goes. */
      width: z.number().nullable().optional(),
    })
    .optional(),
  autoCompactWindow: z
    .object({
      orchestrator: z.union([z.number(), z.literal(AUTO_COMPACT_WINDOW_WORFY_DEFAULT)]).nullable().optional(),
      other: z.union([z.number(), z.literal(AUTO_COMPACT_WINDOW_WORFY_DEFAULT)]).nullable().optional(),
    })
    .optional(),
  memoryIndicator: z.boolean().optional(),
  insights: z.boolean().optional(),
  autoUpdate: z.boolean().optional(),
  installAtWaveBoundary: z.boolean().optional(),
  /** Each field given is chosen, the default value too; the others stay as they are. */
  sessionArchive: sessionArchiveChoiceSchema.optional(),
  /** Chosen once given, the default value too. */
  epicsOlderAfter: epicsOlderAfterSchema.optional(),
  /** Each field given is chosen, as in `sessionArchive`; a value outside BROWSER_SLEEP_BOUNDS is refused. */
  browserSleep: browserSleepChoiceSchema.optional(),
  /** Each field given is chosen, as in `sessionArchive`; a reserve outside AUTOPILOT_RESERVE_BOUNDS is refused. */
  autopilotBudget: autopilotBudgetChoiceSchema.optional(),
  /**
   * Each field given is chosen, as in `sessionArchive`. A change that leaves the edges of the window
   * at the same hour — both given so, or one against the other in force — is refused by the store.
   */
  autopilotRun: autopilotRunChoiceSchema.optional(),
  /** Each field given is chosen, as in `sessionArchive`; a share outside 1–100 is refused. */
  scheduleLimits: scheduleThresholdsChoiceSchema.optional(),
  /** The language of the Guide; once chosen it stays chosen. */
  guideLanguage: guideLanguageSchema.optional(),
  /** Each check field given is chosen, as in `sessionArchive`; work hours given replace the old ones whole. */
  assistantSchedule: assistantScheduleChoiceSchema.optional(),
  /** Each field given is chosen, as in `assistantSchedule`; `onSince` is main's own (assistantAfter), never a patch's. */
  assistant: assistantChoiceSchema.optional(),
  /**
   * The divider of a Product Session — a share outside PRODUCT_SESSION_SPLIT_MIN … 1 − PRODUCT_SESSION_SPLIT_MIN is
   * refused — and its live summary; a field left out stays as it is, and a change that names neither is refused.
   */
  productSession: z
    .object({ split: productSessionSplitSchema.optional(), liveSummary: z.boolean().optional() })
    .refine((change) => change.split !== undefined || change.liveSummary !== undefined, 'a Product Session change names the split or the live summary')
    .optional(),
  prInboxNotify: z.boolean().optional(),
  prInboxDigest: z.boolean().optional(),
  /**
   * The whole View button layout; the store repairs it (repairViewButtons) before it keeps it, so a
   * button left out goes back to its default zone. null is Reset layout: the field goes.
   */
  viewButtons: viewButtonsPatchSchema.nullable().optional(),
  backgroundWhileScheduled: z.boolean().optional(),
  startAtSignIn: z.boolean().optional(),
  /**
   * The Project panel: a field left out stays as it is. Any width: the store brings it into range with
   * clampProjectPanelWidth; null takes it back to the default, the field goes.
   */
  projectPanel: z.object({ width: z.number().nullable().optional(), collapsed: z.boolean().optional() }).optional(),
  /** Chosen once given, the Orchestrator too. */
  openOn: openOnSchema.optional(),
})
export type AppSettingsPatch = z.input<typeof appSettingsPatchSchema>

/** The settings of a Machine with no app-settings.json yet, or an unreadable one. */
export const DEFAULT_APP_SETTINGS: Readonly<AppSettings> = Object.freeze({
  interfaceScale: INTERFACE_SCALE_DEFAULT,
  sidebar: Object.freeze({ collapsed: Object.freeze({}), visible: Object.freeze({ normal: true, focus: true }) }),
  autoCompactWindow: AUTO_COMPACT_WINDOW_DEFAULTS,
  memoryIndicator: true,
  autoUpdate: true,
  revision: 0,
})

/** A fresh copy of the defaults, safe to change. */
export function defaultAppSettings(): AppSettings {
  return {
    interfaceScale: INTERFACE_SCALE_DEFAULT,
    sidebar: { collapsed: {}, visible: { normal: true, focus: true } },
    autoCompactWindow: { ...AUTO_COMPACT_WINDOW_DEFAULTS },
    memoryIndicator: true,
    autoUpdate: true,
    revision: 0,
  }
}

/** Whether "Update automatically" is on: on unless set off. */
export function autoUpdateOf(settings: Pick<AppSettings, 'autoUpdate'>): boolean {
  return settings.autoUpdate ?? true
}

/** Whether "Send daily reports" is on: on unless set off (worfy-insights ticket 05). */
export function insightsOf(settings: Pick<AppSettings, 'insights'>): boolean {
  return settings.insights ?? true
}

/** Whether "Keep worfy running in the background while schedules are active" is on: off unless set on (worfy-schedules ticket 11). */
export function backgroundWhileScheduledOf(settings: Pick<AppSettings, 'backgroundWhileScheduled'>): boolean {
  return settings.backgroundWhileScheduled ?? false
}

/** Whether "Start worfy when I sign in" is on: off unless set on (worfy-schedules ticket 11). */
export function startAtSignInOf(settings: Pick<AppSettings, 'startAtSignIn'>): boolean {
  return settings.startAtSignIn ?? false
}

/** Whether "Install updates at a Wave boundary" is on: off unless set on (worfy-dev-speed ticket 07). */
export function installAtWaveBoundaryOf(settings: Pick<AppSettings, 'installAtWaveBoundary'>): boolean {
  return settings.installAtWaveBoundary ?? false
}

/** The width of the sidebar the person chose, else SIDEBAR_WIDTH_DEFAULT; the window may show it narrower (sidebar-width.ts). */
export function sidebarWidthOf(settings: Pick<AppSettings, 'sidebar'>): number {
  return settings.sidebar.width ?? SIDEBAR_WIDTH_DEFAULT
}

/** The Project panel as the person left it: the width dragged to, else 320 px, and whether it is folded into its strip. */
export function projectPanelOf(settings: Pick<AppSettings, 'projectPanel'>): { width: number; collapsed: boolean } {
  return { width: settings.projectPanel?.width ?? PROJECT_PANEL_WIDTH_DEFAULT, collapsed: settings.projectPanel?.collapsed ?? false }
}

/** The view a window starts on: the one the person chose, else the Orchestrator's conversation. */
export function openOnOf(settings: Pick<AppSettings, 'openOn'>): OpenOn {
  return settings.openOn ?? OPEN_ON_DEFAULT
}

/** The Mind map's share of a Product Session's screen: the one the person chose, else 60 / 40. */
export function productSessionSplitOf(settings: Pick<AppSettings, 'productSession'>): number {
  return settings.productSession?.split ?? PRODUCT_SESSION_SPLIT_DEFAULT
}

/** Whether a Product Session shows the live summary while the advisor works: on unless set off (Settings → Sessions). */
export function liveSummaryOf(settings: Pick<AppSettings, 'productSession'>): boolean {
  return settings.productSession?.liveSummary ?? true
}

/** Whether a new review request or reply in the PR inbox gives a system notification: on unless set off (Settings → Pull requests). */
export function prInboxNotifyOf(settings: Pick<AppSettings, 'prInboxNotify'>): boolean {
  return settings.prInboxNotify ?? true
}

/** Whether the first focus of the day shows the morning digest of the PR inbox: on unless set off (Settings → Pull requests). */
export function prInboxDigestOf(settings: Pick<AppSettings, 'prInboxDigest'>): boolean {
  return settings.prInboxDigest ?? true
}

/**
 * The View button layout in force: the one the person made, else the default. It belongs to this
 * Machine (Q5 of the worfy-layout spec), and a window on a Linked machine's Project shows it too (Q13)
 * with no channel of its own: `appSettings.get`, `.set` and `.changed` are `local`
 * (src/shared/ipc/app-settings.ts), and from such a window a `local` channel goes to this Machine's
 * main, not to the Linked machine (routeOf of src/renderer/ipc.ts).
 */
export function viewButtonsOf(settings: Pick<AppSettings, 'viewButtons'>): ViewButtons {
  return settings.viewButtons ?? defaultViewButtons()
}

/** The Auto-approval mode of Project `projectId`: its entry, else Off. */
export function autoApprovalOf(settings: Pick<AppSettings, 'autoApproval'>, projectId: string): AutoApprovalMode {
  const modes = settings.autoApproval
  return modes !== undefined && Object.hasOwn(modes, projectId) ? (modes[projectId] ?? 'off') : 'off'
}

/** Whether Auto-continue is on for Project `projectId`: its entry, else off. */
export function autoContinueOf(settings: Pick<AppSettings, 'autoContinue'>, projectId: string): boolean {
  const on = settings.autoContinue
  return on !== undefined && Object.hasOwn(on, projectId) && on[projectId] === true
}

/** The archive settings in force: each field the person chose, else its default. */
export function sessionArchiveOf(settings: Pick<AppSettings, 'sessionArchive'>): SessionArchive {
  return {
    after: settings.sessionArchive?.after ?? SESSION_ARCHIVE_DEFAULTS.after,
    ticketDone: settings.sessionArchive?.ticketDone ?? SESSION_ARCHIVE_DEFAULTS.ticketDone,
  }
}

/** When a sidebar Epic without work moves into «Older»: the person's choice, else EPICS_OLDER_AFTER_DEFAULT. */
export function epicsOlderAfterOf(settings: Pick<AppSettings, 'epicsOlderAfter'>): EpicsOlderAfter {
  return settings.epicsOlderAfter ?? EPICS_OLDER_AFTER_DEFAULT
}

/** The Browser sleep settings in force: each field the person chose, else its default. */
export function browserSleepOf(settings: Pick<AppSettings, 'browserSleep'>): BrowserSleep {
  const chosen = settings.browserSleep
  return {
    maxLive: chosen?.maxLive ?? BROWSER_SLEEP_DEFAULTS.maxLive,
    offscreenSeconds: chosen?.offscreenSeconds ?? BROWSER_SLEEP_DEFAULTS.offscreenSeconds,
    idleMinutes: chosen?.idleMinutes ?? BROWSER_SLEEP_DEFAULTS.idleMinutes,
    zoom: chosen?.zoom ?? BROWSER_SLEEP_DEFAULTS.zoom,
  }
}

/** The Autopilot budget settings in force: each field the person chose, else its default. */
export function autopilotBudgetOf(settings: Pick<AppSettings, 'autopilotBudget'>): AutopilotBudgetSettings {
  return {
    enabled: settings.autopilotBudget?.enabled ?? AUTOPILOT_BUDGET_DEFAULTS.enabled,
    reservePercent: settings.autopilotBudget?.reservePercent ?? AUTOPILOT_BUDGET_DEFAULTS.reservePercent,
  }
}

/**
 * The Run settings in force: the window from each edge the person chose, else 23:00–07:00; the mode
 * the person chose, else Budget-aware while the daily budget is on and Fastest while it is off.
 */
export function autopilotRunOf(settings: Pick<AppSettings, 'autopilotRun' | 'autopilotBudget'>): AutopilotRunSettings {
  const mode = settings.autopilotRun?.mode ?? (autopilotBudgetOf(settings).enabled ? 'budget-aware' : 'fastest')
  return { mode, window: startWindowOf(settings.autopilotRun) }
}

/** The Limits thresholds of scheduled runs in force: each the person chose, else its default. */
export function scheduleThresholdsOf(settings: Pick<AppSettings, 'scheduleLimits'>): ScheduleThresholds {
  const { fiveHour = SCHEDULE_THRESHOLD_DEFAULTS.fiveHour, week = SCHEDULE_THRESHOLD_DEFAULTS.week } = settings.scheduleLimits ?? {}
  return { fiveHour, week }
}

type WindowSettings = Pick<AppSettings, 'autoCompactWindow' | 'autoCompactWindowChosen'>

/**
 * Whether the person chose the window of `role` in Settings: marked so, or off worfy's default —
 * which only a choice can make it.
 */
export function autoCompactWindowChosen(settings: WindowSettings, role: AutoCompactRole): boolean {
  return settings.autoCompactWindowChosen?.[role] === true || settings.autoCompactWindow[role] !== AUTO_COMPACT_WINDOW_DEFAULTS[role]
}

/** Where the window of a role comes from, as Settings → Sessions names it. */
export type AutoCompactWindowSource =
  /** The person chose "Custom": worfy passes this window. */
  | { kind: 'custom'; window: number }
  /** The person chose "Claude Code default": worfy passes nothing. */
  | { kind: 'claude-code-default' }
  /** Nothing chosen, and the user's ~/.claude/settings.json has a window: worfy passes nothing, Claude Code takes that one. */
  | { kind: 'user-settings'; window: number }
  /** Nothing chosen and nothing in settings.json: worfy passes its own default. */
  | { kind: 'worfy-default'; window: number }

/**
 * The source of the window of `role`, in this order: the person's choice in Settings, then
 * `userWindow` — `autoCompactWindow` of the user's ~/.claude/settings.json, null when it has none —
 * then worfy's default.
 */
export function autoCompactWindowSource(settings: WindowSettings, role: AutoCompactRole, userWindow: number | null): AutoCompactWindowSource {
  if (autoCompactWindowChosen(settings, role)) {
    const window = settings.autoCompactWindow[role]
    return window === null ? { kind: 'claude-code-default' } : { kind: 'custom', window }
  }
  if (userWindow !== null) return { kind: 'user-settings', window: userWindow }
  return { kind: 'worfy-default', window: AUTO_COMPACT_WINDOW_DEFAULTS[role] }
}

/**
 * The autocompact window a Session's Claude Code is started with: the Orchestrator's for a
 * Project's Orchestrator (Autopilot's included), the other one for any other Session, by
 * autoCompactWindowSource; null — pass nothing.
 */
export function autoCompactWindowFor(settings: WindowSettings, orchestrator: boolean, userWindow: number | null): number | null {
  const source = autoCompactWindowSource(settings, orchestrator ? 'orchestrator' : 'other', userWindow)
  return source.kind === 'custom' || source.kind === 'worfy-default' ? source.window : null
}

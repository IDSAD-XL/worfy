// The `update` domain (worfy-update epic, ADR-0089): whether a newer `main` is there for the Stable
// copy, its build in worfy's own clone (ticket 03), and from ticket 04 on the restart and the roll back. Main keeps the state in
// `<dataRoot>/update/state.json` (src/main/update/state.ts) and sends the whole snapshot on each
// change. Every channel is `local`: each Machine updates its own Stable copy, and a Linked machine
// never sees this one's.
import { z } from 'zod'
import { vendorIdSchema } from '../vendors/vendor'
import { eventChannel, invokeChannel } from './channels'

const sha = z.string().regex(/^[0-9a-f]{7,40}$/u)
/** A build number (scripts/build-version.ts, buildNumber): the commits from the start of the history. */
const buildNumberSchema = z.number().int().positive()

/** The repository the Stable copy updates from: GitHub's API (src/main/update/github.ts) and its pages ("What's new"). */
export const UPDATE_REPO = 'IDSAD-XL/worfy'
/** Its page on github.com; the PRs and the comparisons of "What's new" lie under it. */
export const UPDATE_REPO_PAGE = `https://github.com/${UPDATE_REPO}`

/** The last check: done (`ok`) or skipped (no network, GitHub refused or failed) with the reason. */
export const updateLastCheckSchema = z.object({
  at: z.iso.datetime(),
  result: z.enum(['ok', 'skipped']),
  reason: z.string().optional(),
})
export type UpdateLastCheck = z.infer<typeof updateLastCheckSchema>

/**
 * A newer head of `main` with a green `ci-ok` that changes the app or the Harness. `version` is
 * `<package.json version on that commit>+<7 characters of the SHA>`. `quiet`: it is the commit the
 * user rolled back from, so the signals of tickets 03, 06 and 07 stay silent until the next commit.
 * `number`: its build number (ticket 14), the number of the copy that runs plus GitHub's `ahead_by`;
 * absent when either is not known, and the texts then name `version`. `committedAt`: when the head
 * was committed, as GitHub said it (worfy-polish ticket 156); "Update automatically" builds it only
 * once main has been quiet that long. Absent when not known; a value that is no time is dropped.
 */
export const availableUpdateSchema = z.object({
  sha,
  version: z.string().min(1),
  quiet: z.boolean(),
  number: buildNumberSchema.optional(),
  committedAt: z.iso.datetime().optional().catch(undefined),
})
export type AvailableUpdate = z.infer<typeof availableUpdateSchema>

/**
 * The step a build runs (ticket 16), written by main before each spawn: `fetch` (git clone or fetch,
 * then the checkout), `install` (`pnpm install`), `electron` (the download of Electron again, only
 * when it did not finish, ticket 15) and `package` (`pnpm package`).
 */
export const UPDATE_BUILD_STEPS = ['fetch', 'install', 'electron', 'package'] as const
export type UpdateBuildStep = (typeof UPDATE_BUILD_STEPS)[number]

/** The build of an Update in worfy's own clone (ticket 03). */
export const updateBuildSchema = z.object({
  phase: z.enum(['idle', 'building', 'ready', 'failed']),
  sha: sha.optional(),
  version: z.string().optional(),
  appPath: z.string().optional(),
  log: z.string().optional(),
  /** The tools the build needs and did not find (git, node, pnpm). */
  missing: z.array(z.string()).optional(),
  /** Why a failed build could not begin, go on or be written (worfy-polish ticket 336); without it the log tells. */
  reason: z.string().optional(),
  /**
   * While it builds (ticket 16): when the build began, the step it runs and when that step began,
   * and how many steps it has as far as is known: 3, or 4 once the step `electron` came. A state
   * written before ticket 16 has none of them and still reads.
   */
  startedAt: z.iso.datetime().optional(),
  step: z.enum(UPDATE_BUILD_STEPS).optional(),
  stepStartedAt: z.iso.datetime().optional(),
  steps: z.union([z.literal(3), z.literal(4)]).optional(),
})

/**
 * The commit and the build version of the copy that runs. `commit` is a full or a short SHA.
 * `number`: its build number (ticket 14), absent for a build without one.
 */
export const updateRunningSchema = z.object({ commit: z.string(), version: z.string(), number: buildNumberSchema.optional() })
export type UpdateRunning = z.infer<typeof updateRunningSchema>

/**
 * The whole state of the epic; the later tickets fill in their fields. Every field has its empty
 * value, so a file that lacks one still reads.
 */
export const updateStateSchema = z.object({
  lastCheck: updateLastCheckSchema.nullable().default(null),
  available: availableUpdateSchema.nullable().default(null),
  build: updateBuildSchema.default({ phase: 'idle' }),
  /** Nothing works: no Session in a turn, no scheduled run under way, no Autopilot run at work (ticket 04, spec R6). */
  idle: z.boolean().default(false),
  /** The copy kept as worfy-stable.previous (tickets 02, 04), with its build number when known (ticket 14). */
  previous: z.object({ version: z.string(), number: buildNumberSchema.optional() }).nullable().default(null),
  /** The SHA the user rolled back from (ticket 04): its Update is quiet. */
  rolledBackFrom: z.string().nullable().default(null),
  /** The installed Harness is behind the one of this copy (ticket 05). */
  harnessBehind: z.object({ from: z.string(), to: z.string() }).nullable().default(null),
  running: updateRunningSchema.nullable().default(null),
  /**
   * How the last restart into an Update ended (ticket 04). `at`: when that restart was asked
   * (restart.json), so two equal results of two restarts stay two (ticket 07's toast).
   */
  lastRestart: z
    .object({ ok: z.boolean(), action: z.string(), version: z.string(), reason: z.string().optional(), at: z.iso.datetime().optional() })
    .nullable()
    .default(null),
  /**
   * The last ready build set aside right before its install (worfy-polish ticket 53): it was not ahead
   * of the commit that ran then (`running`). `reason` says why. Absent when none was.
   */
  discarded: z.object({ sha, version: z.string(), running: z.string(), reason: z.string(), at: z.iso.datetime() }).optional(),
  /** The Harness of the new copy was not installed after the restart (ticket 05). */
  harnessAfterUpdate: z.literal('failed').nullable().default(null),
  /**
   * The hash of the files `pnpm install` depends on in the clone, written after its last build that
   * was ready (worfy-polish ticket 156; src/main/update/build.ts, dependencyHash): the same hash and a
   * node_modules on its place skip `pnpm install`. Dropped before each `pnpm install`. A worfy
   * before that ticket drops the field when it reads the file, so its own next write removes it and
   * the build after that installs again. A value that is no hash is dropped, not the whole state.
   */
  dependencies: z
    .object({ hash: z.string().regex(/^[0-9a-f]{64}$/u) })
    .optional()
    .catch(undefined),
  /**
   * The process of the build step that runs, and when it was written down (worfy-polish ticket 531;
   * src/main/update/left-process.ts). Dropped at the end of a build, so one that stands here was left by a worfy that went
   * during a step: the next build looks whether it still runs before it touches the clone.
   */
  buildProcess: z.object({ pid: z.number().int().positive(), at: z.iso.datetime() }).optional().catch(undefined),
  /**
   * The commands worfy runs now from its own copy, `codex` and `claude`, each as `buildProcess` (worfy-polish ticket 604;
   * src/main/update/left-commands.ts). Those that stand here at a start were left by a worfy that fell over, and are stopped.
   */
  commands: z.array(z.object({ pid: z.number().int().positive(), at: z.iso.datetime() })).optional().catch(undefined),
  /**
   * "Install updates at a Wave boundary" (worfy-dev-speed ticket 07; src/main/update/wave-boundary.ts): the built
   * Update the Orchestrators were told to finish their Wave for, when (`at`), and the Projects told with the Epic each
   * one runs. `expired`: the wait is over — nothing was quiet within WAVE_BOUNDARY_LIMIT_MS of `at` (the owner is told),
   * or `failed`: an install of this build failed, or the Wave ended and the restart was refused (worfy-polish ticket
   * 335), and another toast tells it. Null while no Update waited
   * so; a value that does not read is dropped, not the state.
   */
  waveBoundary: z
    .object({
      sha,
      version: z.string().min(1),
      at: z.iso.datetime(),
      projects: z.array(z.object({ projectId: z.string().min(1), epic: z.string().min(1) })),
      expired: z.boolean(),
      failed: z.boolean().optional(),
    })
    .nullable()
    .default(null)
    .catch(null),
  /**
   * When worfy continued a Project's Orchestrator after a restart at a Wave boundary (ms since the epoch), within the
   * last hour: the cap of worfy-continuity (2 within the hour) counts them, as an Orchestrator that was idle before the
   * restart has no record in live-sessions.json to count them in.
   */
  waveContinued: z
    .array(z.object({ projectId: z.string().min(1), at: z.number().int().nonnegative() }))
    .default([])
    .catch([]),
  /**
   * The continuations after a restart at a Wave boundary that wait for the lift of their Project's pause (worfy-polish
   * ticket 183), one per Project: the Epic, and the version and the time (ms) of the restart that caused them. `settled`:
   * it will not go (a person worked in the Orchestrator meanwhile); kept so that its restart does not bring it back.
   * `failed`: that restart did not install the Update, or no restart came, as WaveBoundary.letGo of
   * src/main/update/wave-boundary.ts has it (`at`: when that was seen); the continuation says so (worfy-polish ticket 447). `until`: no restart came, and from
   * then on (ms) nothing goes; absent once a pause has held it. One stands here from before it is sent until it went, so that
   * a crash in between loses none. `outrun`, beside `settled`: a person holds it, by a message in the queue or an Interrupt;
   * the start after sends nothing, and says so (worfy-polish ticket 474).
   */
  waveHeld: z
    .array(z.object({ projectId: z.string().min(1), epic: z.string().min(1), version: z.string().min(1), at: z.number().int().nonnegative(), settled: z.literal(true).optional(), failed: z.literal(true).optional(), until: z.number().int().nonnegative().optional(), outrun: z.literal(true).optional() }))
    .default([])
    .catch([]),
  /**
   * The Orchestrators that waited for the Limits by Auto-continue when worfy restarted itself, and when that was (ms; worfy-polish
   * ticket 447; src/main/update/limits-waits.ts): the start after waits on for each. Absent after any other quit, and
   * once taken; a value that does not read is dropped, not the state.
   */
  limitsWaits: z
    .object({
      at: z.number().int().nonnegative(),
      waits: z.array(
        z.object({
          projectId: z.string().min(1),
          vendor: vendorIdSchema,
          /** The Vendor's id of the session that was refused: no other one gets the continuation. */
          sessionId: z.string().min(1),
          /** When the continuation goes, and since when the Orchestrator waits (null: not known), in ms. */
          until: z.number(),
          since: z.number().nullable(),
          /** As LimitsWait has them: the window that resets (null: none reported), a reset far away, a passing 429. */
          window: z.string().nullable(),
          far: z.boolean(),
          rateLimited: z.boolean(),
          /** LimitsWait.tried, in ms; absent when nothing was tried, and in the state of an older build. */
          triedAt: z.number().optional().catch(undefined),
        }),
      ),
    })
    .optional()
    .catch(undefined),
})
export type UpdateState = z.output<typeof updateStateSchema>

/**
 * What a window sees: the state, whether Update is on for this copy (only the packaged Stable copy,
 * or WORFY_UPDATE=1; spec R1), whether a check runs now and whether "Restart when idle" waits (ticket
 * 04; kept in memory only: a wish of this run, not of the next). `current`: the build version and
 * the build number of this run (ticket 14), only when it has a number; unlike `running`, which the
 * last check wrote, it is never a copy of an earlier run, so the texts of the first start after a
 * restart name the new copy by its number.
 */
export const updateSnapshotSchema = updateStateSchema.extend({
  enabled: z.boolean(),
  checking: z.boolean(),
  restartWhenIdle: z.boolean().default(false),
  /**
   * A restart into an Update or a roll back began: worfy quits now (ticket 16; in memory only, like
   * `restartWhenIdle`). Absent reads as no.
   */
  restarting: z.boolean().optional(),
  /**
   * Why worfy gave up a restart it was to make by itself, and when (worfy-polish ticket 335): "Restart when idle" met
   * a refusal that is not of the moment, or the wait for a Wave boundary ended before its restart could be made. In
   * memory only; gone with the next press of a restart button. Absent when there was none.
   */
  restartRefused: z.object({ reason: z.string(), at: z.iso.datetime() }).optional(),
  current: z.object({ version: z.string().min(1), number: buildNumberSchema }).optional(),
})
export type UpdateSnapshot = z.output<typeof updateSnapshotSchema>

/** The snapshot now; the window then follows `update.changed`. */
export const updateStateChannel = invokeChannel('update.state', z.void(), updateSnapshotSchema, 'local')

/** Checks now ("Check now"); a check that runs already is the one answered. Answers the snapshot after it. */
export const updateCheck = invokeChannel('update.check', z.void(), updateSnapshotSchema, 'local')

/**
 * Builds the Available update in worfy's own clone ("Update worfy", ticket 03): again after a
 * failure, not when it is built already. Answers the snapshot at once, with the build begun; its
 * steps and its end come as `update.changed`. Fails with the reason when there is nothing to build
 * or the same Update builds already (ticket 16).
 */
export const updateInstall = invokeChannel('update.install', z.void(), updateSnapshotSchema, 'local')

/** Opens build.log of the last build with the program of the system ("Show log"); fails when there is none. */
export const updateShowLog = invokeChannel('update.showLog', z.void(), z.void(), 'local')

/**
 * What a restart button answers (ticket 04): worfy quits now (`quitting`), "Restart when idle" waits
 * (`waiting`), the wish or the roll back was cancelled, or a refusal with its reason. `busy`: refused
 * because a Session works, or an Autopilot Wave or a scheduled run is under way (the wish of "Restart when idle" and a
 * roll back; "Restart now" is not refused for it, worfy-continuity ticket 08). `temporary`: refused for
 * the moment (GitHub's comparison failed, an Update builds, a roll back asks): the wish of "Restart when
 * idle" tries again by itself (worfy-polish ticket 335).
 */
export const restartAnswerSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('quitting') }),
  z.object({ outcome: z.literal('waiting') }),
  z.object({ outcome: z.literal('cancelled') }),
  z.object({ outcome: z.literal('refused'), reason: z.string(), busy: z.boolean().optional(), temporary: z.boolean().optional() }),
])
export type RestartAnswer = z.infer<typeof restartAnswerSchema>

/**
 * "Restart now" (`now`, when an Update is built; during work too, worfy-continuity ticket 08: the press
 * is the consent to the quit's grace and the suspension of the Autopilot Runs), "Restart when idle"
 * (`idle`: now when nothing works, else once nothing works) and the cancel of that wish (`cancel`). A
 * press of "Restart now" drops the wish too. The press is the consent to the Harness of the new copy
 * (spec R5).
 */
export const updateRestart = invokeChannel('update.restart', z.object({ when: z.enum(['now', 'idle', 'cancel']) }), restartAnswerSchema, 'local')

/** "Roll back to previous version": a native dialog asks first (spec R8); `cancelled` when it was said no. */
export const updateRollback = invokeChannel('update.rollback', z.void(), restartAnswerSchema, 'local')

/** One PR of "What's new": its title, as GitHub has it (text to show as text only), and its number. */
export const whatsNewItemSchema = z.object({ title: z.string().min(1), number: z.number().int().positive() })
export type WhatsNewItem = z.infer<typeof whatsNewItemSchema>

/**
 * "What's new" (ticket 10, spec R13): the PRs merged between the copy that runs and the new
 * `version`, newest first. `more`: the comparison gave all the commits it can (250), so there may be
 * more; `compareUrl` is its page on github.com.
 */
export const whatsNewSchema = z.object({
  version: z.string().min(1),
  items: z.array(whatsNewItemSchema),
  more: z.boolean(),
  compareUrl: z.string().startsWith('https://github.com/'),
})
export type WhatsNew = z.infer<typeof whatsNewSchema>

/**
 * The PRs between the copy that runs and the Available update (or the build that runs or is ready).
 * Fails with the reason: Update off, nothing to compare with, no network, GitHub refused.
 */
export const updateWhatsNew = invokeChannel('update.whatsNew', z.void(), whatsNewSchema, 'local')

/** The whole snapshot after a change. */
export const updateChanged = eventChannel('update.changed', updateSnapshotSchema, 'local')

declare module './channels' {
  interface IpcContract {
    'update.state': typeof updateStateChannel
    'update.check': typeof updateCheck
    'update.install': typeof updateInstall
    'update.showLog': typeof updateShowLog
    'update.restart': typeof updateRestart
    'update.rollback': typeof updateRollback
    'update.whatsNew': typeof updateWhatsNew
    'update.changed': typeof updateChanged
  }
}

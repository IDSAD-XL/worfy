// The `projects` domain: the list of Projects, the active one, and each Project's settings.
// Handled in src/main/ipc/projects.ts (ADR-0006).
import { z } from 'zod'
import { projectSettingsAnswerSchema, projectSettingsInputSchema } from '../projects/action-templates'
import { vendorIdSchema } from '../vendors/vendor'
import { eventChannel, invokeChannel } from './channels'
import { returnedMessageSchema } from './sessions'
import { replaySizeSchema, sizesInOrder } from './terminal'

/** A Project as the renderer sees it. */
export const projectViewSchema = z.object({
  /** Stable id, also the name of the Project's data folder: `<folder name>-<sha256(path)[0:8]>`. */
  id: z.string().min(1),
  /** The repository folder name. */
  name: z.string().min(1),
  /** Absolute path of the repository root. */
  path: z.string().min(1),
  /** The checked-out branch (`HEAD` when detached); null when git cannot read the repository. */
  branch: z.string().nullable(),
  /** The Project is paused (src/main/projects/pause.ts): worfy starts nothing new in it by itself. Absent while it is not. */
  paused: z.boolean().optional(),
})
export type ProjectView = z.output<typeof projectViewSchema>

export const projectsStateSchema = z.object({
  projects: z.array(projectViewSchema),
  activeId: z.string().nullable(),
  /** Grows with every change in main; a client keeps the state with the highest revision. */
  revision: z.number().int().nonnegative(),
})
export type ProjectsState = z.output<typeof projectsStateSchema>

const projectId = z.object({ id: z.string().min(1) })

/**
 * The Vendor accounts chosen in "Add project" (worfy-accounts ticket 05, owner's decision 14): one per Vendor that has two
 * accounts or more on the Machine, from projects.accounts.choices. Written into the settings of a Project new to the
 * list before it becomes active, so its first Session already runs on them; a Project already in the list keeps its
 * own. Absent: the Project uses the first account of each Vendor, as a build from before the field adds it.
 */
const newProjectAccountsSchema = z.partialRecord(vendorIdSchema, z.string().min(1)).optional()

/**
 * Opens the system folder picker; null when the user cancels. `purpose` words the picker: the folder
 * of a Project (the default), or the Workflow folder of a Silent mode Project (worfy-harness ticket 24).
 */
export const projectsPickFolder = invokeChannel(
  'projects.pickFolder',
  z.object({ purpose: z.enum(['project', 'workflow-folder']) }).optional(),
  z.object({ path: z.string().nullable() }),
  'desktop',
)

export const projectsList = invokeChannel('projects.list', z.void(), projectsStateSchema, 'project', 'read')

/** One folder of a browsed folder: its path in the form of the Machine's OS, as the Machine gave it. */
export const browsedFolderSchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  /** The name starts with a dot. */
  hidden: z.boolean(),
  /** Holds a `.git` (a folder, or the file of a linked worktree); git is not run. */
  gitRepo: z.boolean(),
})
export type BrowsedFolder = z.output<typeof browsedFolderSchema>

export const browseAnswerSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    path: z.string().min(1),
    /** The folder above; at the root of a Windows drive the list of drives; null at `/` and in that list. */
    parent: z.string().min(1).nullable(),
    /** Only folders (a symbolic link to a folder too), by name; at most 2000. */
    folders: z.array(browsedFolderSchema),
    /** More than 2000 folders: the first 2000 by name are here. */
    truncated: z.boolean(),
    /** These are the drives of a Windows Machine: `path` is their name on the screen, no folder to choose (worfy-polish ticket 525). */
    drives: z.literal(true).optional(),
  }),
  /** The folder cannot be read (no permission, gone): the reason, and its parent to go up. */
  z.object({ ok: z.literal(false), path: z.string().min(1), parent: z.string().min(1).nullable(), reason: z.string().min(1) }),
])
export type BrowseAnswer = z.output<typeof browseAnswerSchema>

/**
 * The folders of one folder of the Machine called (src/main/projects/browse.ts): how a screen of a
 * Linked machine picks a folder for "Add project" there (worfy-link ticket 11), since the system
 * picker of a Machine opens only on its own screen. `null` is the start: the home folder. The whole
 * disk is open (decided without the owner, to confirm): a Linked machine with access on already runs
 * a Terminal there. Paths are in the form of that Machine's OS; the screen goes on only by `path`
 * and `parent` of an answer and never parses or joins them. Only while access is on (`project`).
 */
export const projectsBrowse = invokeChannel('projects.browse', z.object({ path: z.string().min(1).nullable() }), browseAnswerSchema, 'project', 'write')

/**
 * Adds the git repository that contains `path` and makes it active. A subfolder or a linked
 * worktree is resolved to the repository root, and `notice` says so. A folder outside any git
 * repository is not an error of the call: it is answered with `status: 'rejected'` and a reason
 * that the UI shows as it is.
 */
export const projectsAdd = invokeChannel(
  'projects.add',
  z.object({ path: z.string().min(1), vendorAccounts: newProjectAccountsSchema }),
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('added'), project: projectViewSchema, notice: z.string().nullable(), state: projectsStateSchema }),
    z.object({ status: z.literal('rejected'), reason: z.string().min(1) }),
  ]),
  'project',
  'write',
)

export const projectsSelect = invokeChannel('projects.select', projectId, projectsStateSchema, 'local')

/**
 * Pauses the Project or lifts its pause (worfy-polish ticket 183, src/main/projects/pause.ts): on the Machine called,
 * for every window and every Linked machine. A Linked machine does it only where its access allows changes.
 */
export const projectsPause = invokeChannel('projects.pause', z.object({ id: z.string().min(1), paused: z.boolean() }), projectsStateSchema, 'project', 'write')

/** How projects.remove begins its refusal while the Project's Canvas cannot be written; the reason follows (worfy-polish ticket 464). */
export const CANVAS_NOT_SAVED = 'The Canvas of the Project could not be saved: '

/**
 * Removes the Project from the list; its data folder stays. While its Canvas cannot be written it is refused
 * (CANVAS_NOT_SAVED), unless the person agreed to lose what is not saved (`loseCanvas`).
 */
export const projectsRemove = invokeChannel('projects.remove', projectId.extend({ loseCanvas: z.boolean().optional() }), projectsStateSchema, 'project', 'write')

// "Remove project…" (worfy-polish ticket 79, src/main/projects/remove.ts): the Project leaves this
// Machine's Harness too — its Profile, its gate registry entries, the agents' marks and its qmd
// collections, through `project-connect --remove` — so its folders can be connected again. The
// repositories, their files and the user's tickets are never touched. `local`: only the screen of
// the Machine whose Harness it is removes a Project from it; a Linked machine has "Remove from list".

/** What "Remove project…" would remove and what stays; `refused` when the Project cannot be removed so. */
export const removalPreviewSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ready'),
    /** The Profile's name, and the folder `project-connect --remove` deletes. */
    profile: z.string().min(1),
    profileDir: z.string().min(1),
    /** The Project's folder is not there (worfy-polish ticket 313): the Profile was found by its path in the gate registry. */
    folderMissing: z.boolean(),
    /** The paths of its gate registry entries: freed for a new connection. */
    paths: z.array(z.string()),
    /** The agents' marks of the Profile, `<Harness home>/runs/<profile>/`. */
    runs: z.string().min(1),
    /** The qmd collections the Profile names; one another Profile names too stays. */
    qmd: z.array(z.string()),
    mode: z.enum(['full', 'silent']),
    /**
     * The Workflow folder of a Silent mode Profile; null in Full mode. `inside`: the default one, in
     * the Profile folder (removed with it while it is empty); otherwise the user's own folder, which stays.
     * `earlier`: the default folder is not the Project's any more (it is in Full mode, or in a folder of the
     * user's choice) but still holds files or git history, so the Harness refuses the removal.
     */
    workflowFolder: z.object({ path: z.string().min(1), inside: z.boolean(), holdsFiles: z.boolean(), earlier: z.literal(true).optional() }).nullable(),
    /** Other listed Projects inside its folder, as `<name> (<path>)`: they share the Profile and stay in the list without it. */
    alsoListed: z.array(z.string()),
  }),
  z.object({ status: z.literal('refused'), reason: z.string().min(1) }),
])
export type RemovalPreview = z.output<typeof removalPreviewSchema>

/** What is in the way of the removal in a default Workflow folder that `holdsFiles`: the dialog and main say it in one way. */
export const heldWorkflowFolder = (folder: { path: string; earlier?: true }): string =>
  folder.earlier === true
    ? `The earlier Workflow folder ${folder.path} of this Project still holds files or the git history of its tickets`
    : `The Workflow folder ${folder.path} holds the project's own files (its tickets)`

/** What the dialog showed when the person said yes (`paths`: of the gate registry entries). Main removes only that: when any of it has changed, it refuses. */
const removalConfirmedSchema = z.strictObject({ profile: z.string().min(1), folderMissing: z.boolean(), paths: z.array(z.string().min(1)).min(1) })
export type RemovalConfirmed = z.output<typeof removalConfirmedSchema>

export const projectsRemovalPreview = invokeChannel('projects.removal.preview', projectId, removalPreviewSchema, 'local')

/**
 * Removes the Project from the Harness of this Machine, then from the list. A refusal of the Harness
 * leaves the Project in the list, with the script's words; `workflowFolder` names the default Workflow
 * folder when it holds the project's own files, so the dialog can show it in Finder. `canvasNotSaved`: refused, with
 * nothing removed, because the Project's Canvas could not be written; `loseCanvas` removes it all the same.
 */
export const projectsRemoveProject = invokeChannel(
  'projects.removeProject',
  z.object({ id: z.string().min(1), confirmed: removalConfirmedSchema, loseCanvas: z.boolean().optional() }),
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('removed'), state: projectsStateSchema, notes: z.array(z.string()) }),
    z.object({ status: z.literal('refused'), reason: z.string().min(1), workflowFolder: z.string().nullable(), canvasNotSaved: z.literal(true).optional() }),
  ]),
  'local',
)

/**
 * Shows the default Workflow folder of the Project's Profile in the file manager of this Machine (the
 * path is main's own, never the window's). `local`, like the removal it belongs to.
 */
export const projectsRemovalReveal = invokeChannel('projects.removal.reveal', projectId, z.object({ path: z.string() }), 'local')

export const projectsSettingsGet = invokeChannel('projects.settings.get', projectId, projectSettingsAnswerSchema, 'project', 'read')

/** Saves the settings; a template with an unknown placeholder fails the input schema. */
export const projectsSettingsSet = invokeChannel(
  'projects.settings.set',
  z.object({ id: z.string().min(1), settings: projectSettingsInputSchema }),
  projectSettingsAnswerSchema,
  'project',
  'write',
)

/**
 * The default settings for the Harness found on the machine now (worfy-harness ticket 12): what
 * "Reset to default" puts into the fields. Main looks for the Harness on every call.
 */
export const projectsSettingsDefaults = invokeChannel('projects.settings.defaults', z.void(), projectSettingsAnswerSchema, 'project', 'read')

/**
 * The Vendor accounts of this Machine a Project can use (worfy-accounts ticket 05): for each Vendor, its first account,
 * then the ones added. Labels only — who an account is signed in as stays in Settings → Vendors of this Machine
 * (`vendors.accounts`, `local`). The label of a first account is null while it is its Vendor's only one. Handled in
 * src/main/ipc/project-accounts.ts; `read`, so a Linked machine sees what it may choose from.
 */
export const projectAccountChoicesSchema = z.object({
  vendors: z.array(z.object({ vendor: vendorIdSchema, accounts: z.array(z.object({ id: z.string().min(1), label: z.string().nullable() })) })),
})
export type ProjectAccountChoices = z.output<typeof projectAccountChoicesSchema>

export const projectsAccountsChoices = invokeChannel('projects.accounts.choices', z.void(), projectAccountChoicesSchema, 'project', 'read')

/** A running Session of a Project as the confirmation of an account change names it. */
export const runningSessionSchema = z.object({
  sessionId: z.string().min(1),
  name: z.string().min(1),
  /** The Node it runs on, whose field gets the messages of its queue: a Session Node has its own, the Orchestrator's is in its Session view. Absent: on none, or an older worfy. */
  node: z.object({ id: z.string().min(1), kind: z.enum(['orchestrator', 'session']) }).optional(),
  /** How many messages of a person wait in its queue; absent: none, or an older worfy does not say. */
  waiting: z.number().int().positive().optional(),
})
export type RunningSession = z.output<typeof runningSessionSchema>

/** What waited in the queue of a Session the change of the account stopped, for the field of its Node (worfy-polish ticket 581). */
export const returnedSessionSchema = z.object({ sessionId: z.string().min(1), node: runningSessionSchema.shape.node.unwrap(), messages: z.array(returnedMessageSchema) })
export type ReturnedSession = z.output<typeof returnedSessionSchema>
const returned = z.array(returnedSessionSchema).optional()

/**
 * Moves Project `id` to Vendor account `accountId` of `vendor` (worfy-accounts ticket 05; owner's decision 7, advisor's
 * decisions 8 and 9). While an Autopilot run of the Project goes on it changes nothing and answers `autopilot`: the
 * run is stopped first. While Sessions of the Project run on that Vendor it changes nothing and answers `confirm`, naming
 * them; a call whose `stop` names every one of them stops them, then writes the account (`changed`). A Session that
 * started after the confirmation is named in a new one. An account that is not one of this Machine's for `vendor` is
 * refused. A Linked machine changes it with Full access only (ADR-0066); adding an account and signing in to one stay
 * on the Machine (`vendors.*`, `local`).
 * `takeQueue`: the caller puts the messages of a person that wait in the queues of the stopped Sessions back into the
 * fields of their Nodes, and gets them in `returned`, which stands in every answer once Sessions were stopped; without it
 * such messages refuse the change (worfy-polish ticket 581). `failed`: the Sessions were stopped and the account was not
 * changed; only a caller with something returned gets it, any other the error.
 */
export const projectsAccountsSet = invokeChannel(
  'projects.accounts.set',
  z.object({ id: z.string().min(1), vendor: vendorIdSchema, accountId: z.string().min(1), stop: z.array(z.string().min(1)).optional(), takeQueue: z.boolean().optional() }),
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('changed'), settings: projectSettingsAnswerSchema, returned }),
    z.object({ status: z.literal('confirm'), sessions: z.array(runningSessionSchema).min(1), returned }),
    z.object({ status: z.literal('autopilot'), returned }),
    z.object({ status: z.literal('failed'), reason: z.string(), returned }),
  ]),
  'project',
  'write',
)
export type AccountChange = z.output<(typeof projectsAccountsSet)['output']>

/**
 * A Project's own word list for Masking, in plain text (worfy-prompt-privacy ticket 05). Of any length, as the store keeps it:
 * «Always mask» puts a whole token or key on it, and a list refused here could be neither read nor edited (worfy-polish ticket
 * 532). What a person adds in Project settings has the limits of wordsRefusal (src/main/projects/settings.ts).
 */
const ownWordsSchema = z.object({ words: z.array(z.string()) })

/**
 * The own word list of a Project — clients, companies, projects, internal hosts — as Masking hides them
 * (worfy-prompt-privacy ticket 05). Kept in the Masking store, a 0600 file, never in settings.json (advisor's decision
 * 6). `local`: the list in plain text is seen in Project settings on this Machine only, never by a Linked machine.
 * `lost`: why the list, answered empty, is not known until it is saved again (worfy-polish ticket 437).
 */
export const projectsMaskingWordsGet = invokeChannel('projects.masking.words.get', projectId, ownWordsSchema.extend({ lost: z.string().optional() }), 'local')

/** Saves the own word list: each word trimmed, empty ones and repeats left out. Answers the list as saved. `local`, as the read. */
export const projectsMaskingWordsSet = invokeChannel('projects.masking.words.set', z.object({ id: z.string().min(1), ...ownWordsSchema.shape }), ownWordsSchema, 'local')

/**
 * A screen of a Linked machine shows Project `projectId` of this Machine (null: none any more;
 * worfy-link ticket 09). `screen` names the screen among those of the calling client. While some
 * screen shows a Project, this Machine keeps its Orchestrator and its documents open, as it does
 * for its active Project; a client that leaves (its connection closed, access switched off) lets
 * go of all its screens. The active Project of this Machine does not change.
 */
export const projectsHold = invokeChannel(
  'projects.hold',
  z.object({ screen: z.string().min(1).max(100), projectId: z.string().min(1).nullable() }),
  z.object({ projectId: z.string().nullable() }),
  'project',
  'write',
)

/** Sent to every window after a Project's settings, or its own words of Masking, were saved, so the action buttons (ticket 23) follow at once. */
export const projectsSettingsChanged = eventChannel('projects.settings.changed', z.object({ id: z.string().min(1), settings: projectSettingsAnswerSchema }), 'project', 'read')

/** Sent to every window after any change of the list or of the active Project. */
export const projectsChanged = eventChannel('projects.changed', projectsStateSchema, 'project', 'read')

// ── the team reviewer (worfy-human-review ticket 09) ─────────────────────────
// A Project's reviewer skill in its team's voice lives in the private folder of its Profile,
// <Profile folder>/state/human-review/ (src/main/projects/review-offer.ts); worfy reads it, starts the
// generator skill that writes it, and deletes it on the user's word.

/**
 * The team reviewer as "Project settings…" shows it. `built`: the reviewer skill is there; `builtAt`
 * is when it was written (ISO), `pullRequests` how many pull requests its history read (null when
 * meta.json does not say). `short`: the last read found too little history for a voice —
 * `substantive` of `threshold` comments. `none`: neither. `unavailable`: the Profile folder cannot be
 * found, with the reason.
 */
export const teamReviewerStateSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('none') }),
  z.object({ status: z.literal('built'), builtAt: z.string().min(1), pullRequests: z.number().int().nonnegative().nullable() }),
  z.object({ status: z.literal('short'), substantive: z.number().int().nonnegative(), threshold: z.number().int().positive() }),
  z.object({ status: z.literal('unavailable'), reason: z.string() }),
])
export type TeamReviewerState = z.output<typeof teamReviewerStateSchema>

/** The team reviewer of a Project: reads its private folder, changes nothing. */
export const projectsReviewerGet = invokeChannel('projects.reviewer.get', projectId, teamReviewerStateSchema, 'project', 'read')

/**
 * "Build": a new Session Node in the Project's root, on Claude Code, whose first message is the
 * generator skill (TEAM_REVIEWER_COMMAND), as "Ship ticket" starts one. `refresh: true` — "Update"
 * (worfy-human-review ticket 10): the first message is TEAM_REVIEWER_REFRESH_COMMAND instead.
 */
export const projectsReviewerBuild = invokeChannel(
  'projects.reviewer.build',
  projectId.extend({ refresh: z.boolean().optional() }),
  z.object({ nodeId: z.string().min(1), sessionId: z.string().min(1) }),
  'project',
  'write',
)

/** "Delete": erases the private folder of the team reviewer, and only it; answers the state after. */
export const projectsReviewerDelete = invokeChannel('projects.reviewer.delete', projectId, teamReviewerStateSchema, 'project', 'write')

/**
 * "Later", or the offer's toast closed: `humanReview.offer: "later"` in the Project's settings, so the
 * offer is not made again. Answers the settings as saved; every window hears projects.settings.changed.
 */
export const projectsReviewerLater = invokeChannel('projects.reviewer.later', projectId, projectSettingsAnswerSchema, 'project', 'write')

/**
 * Asked by a window that made the Project active (worfy-human-review ticket 10): whether to show the
 * reminder to update the team reviewer. `due` when the reviewer is built and more than 30 days old,
 * and no reminder was shown in the last 30 days; a due one is recorded as `humanReview.remindedAt`
 * in the Project's settings before the answer, so it comes once. `write`: it writes those settings.
 */
export const projectsReviewerRemind = invokeChannel('projects.reviewer.remind', projectId, z.object({ due: z.boolean() }), 'project', 'write')

/**
 * Sent to every window when a Project just added has review history enough for a voice
 * (`review-history probe`: `voice: yes`) and its offer was never answered: the window shows the
 * offer's toast. `read`, as every event but a Terminal's output and a Browser's frames: a window on a
 * Linked machine with read-only access hears it and shows no toast, since its buttons write.
 */
export const projectsReviewerOffer = eventChannel('projects.reviewer.offer', z.object({ projectId: z.string().min(1) }), 'project', 'read')

/**
 * Sent to every window when "Build" (or "Update") started the generator's Session for a Project, from the offer's toast
 * or from Project settings: an offer of that Project still on screen closes, with no "Later" recorded (worfy-polish
 * ticket 360).
 */
export const projectsReviewerBuilding = eventChannel('projects.reviewer.building', z.object({ projectId: z.string().min(1) }), 'project', 'read')

// ── connecting a Project (worfy-harness ticket 24) ─────────────────────────────
//
// "Add project" is one dialog in steps: the folder (projects.connect.inspect), the mode and the
// Workflow folder, the Harness check and the draft Session (projects.connect.draft), the form
// (projects.connect.check) and the write through the Harness's bin/project-connect
// (projects.connect.write). Nothing is written before the last step.
//
// They are `project` (worfy-link ticket 11): "Add project" on a Linked machine runs every step on
// that Machine — its folder, its Harness, its draft Session, its Profile and gate registry — so a
// Linked machine reaches them only while "Linked machines can work with my Projects" is on. A folder
// added for a Linked machine does not become this Machine's active Project. The gh sign-in below
// stays `local`: it types into a terminal of the Machine whose screen shows it.

/** One git repository of a folder: its folder name and its absolute root. */
export const connectRepoSchema = z.object({ name: z.string().min(1), path: z.string().min(1) })

/**
 * What kind of folder the user picked: a git repository (`root` is its root; a subfolder or a linked
 * worktree is resolved to it, and `notice` says so), or a folder that is not in git itself and holds
 * two or more git repositories as direct subfolders (`multi-repo`, ADR-0045).
 */
export const connectFolderSchema = z.object({
  kind: z.enum(['git', 'multi-repo']),
  root: z.string().min(1),
  /** The repositories: the one of a git folder, every one of a multi-repo folder, by name. */
  repos: z.array(connectRepoSchema),
  notice: z.string().nullable(),
  /** The subfolders of a multi-repo folder with a `.git` that git could not read, with its words; they are not connected (worfy-polish ticket 525). */
  refused: z.array(z.object({ name: z.string().min(1), why: z.string().min(1) })).optional(),
  /**
   * The root lies inside %TEMP% of Windows, where Storage Sense may delete files (worfy-windows
   * ticket 61): the Folder step warns. Set only by step 1, and only when true; adding stays allowed.
   */
  insideTemp: z.literal(true).optional(),
})
export type ConnectFolder = z.output<typeof connectFolderSchema>

export const connectModeSchema = z.enum(['full', 'silent'])
export type ConnectMode = z.output<typeof connectModeSchema>

/**
 * A draft of the connection, by harness/profiles/draft.schema.json: profile.json, the text of
 * rules.md and the gate registry entries. Its fields are checked by bin/project-connect, not here.
 */
export const profileDraftSchema = z.object({
  profile: z.record(z.string(), z.unknown()),
  rules: z.string(),
  gate: z.array(z.record(z.string(), z.unknown())),
})
export type ProfileDraft = z.output<typeof profileDraftSchema>

/** A problem bin/project-connect found, at a path of the draft (`profile.commands.test`, `gate[0].match`). */
export const draftIssueSchema = z.object({ path: z.string(), kind: z.string(), message: z.string() })
export type DraftIssue = z.output<typeof draftIssueSchema>

const addedSchema = z.object({ status: z.literal('added'), project: projectViewSchema, notice: z.string().nullable(), state: projectsStateSchema })

/**
 * Step 1: the kind of the folder, only read. A folder the Harness already knows (`bin/profile -C`
 * exits 0) is added to the list at once, as projects.add does (`added`); a new one answers what the
 * dialog needs next (`new`): the folder, and where the Harness keeps its state, for the default
 * Workflow folder `<harnessHome>/projects/<name>/workflow/`.
 */
export const projectsConnectInspect = invokeChannel(
  'projects.connect.inspect',
  z.object({ path: z.string().min(1), vendorAccounts: newProjectAccountsSchema }),
  z.discriminatedUnion('status', [
    addedSchema,
    z.object({ status: z.literal('rejected'), reason: z.string().min(1) }),
    z.object({ status: z.literal('new'), folder: connectFolderSchema, harnessHome: z.string().min(1) }),
  ]),
  'project',
  'write',
)

/**
 * Steps 3 and 4: the Harness check, then the draft Session in `root` (main inspects the folder
 * again). `workflowFolder` is the Workflow folder of Silent mode; null for the default one (a
 * multi-repo folder: the folder itself). Answers the draft with the problems bin/project-connect
 * --check finds in it (`draft`), the reason the Harness stops the connection (`harness`: the dialog
 * sends the user to the first-run screen), a refusal of the choice (`refused`), a Stop (`stopped`),
 * or what went wrong (`failed`). While it runs, projects.connect.activity tells the last action.
 *
 * With `follow` (worfy-polish ticket 435) nothing starts: the call answers how the draft asked for before under `draftId`
 * ends, or ended; `unknown` when main knows none: worfy was started anew since. The dialog sends it for a folder of a
 * Linked machine once the link stopped waiting for the answer. That input has no `root`, so a worfy that does not know
 * `follow` refuses it as no valid input and starts no second Session. projects.connect.write has the same by `writeId`.
 */
export const projectsConnectDraft = invokeChannel(
  'projects.connect.draft',
  z.union([
    z.object({ draftId: z.string().min(1).max(100), follow: z.literal(true) }),
    z.object({ draftId: z.string().min(1).max(100), root: z.string().min(1), mode: connectModeSchema, workflowFolder: z.string().min(1).nullable() }),
  ]),
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('draft'), draft: profileDraftSchema, issues: z.array(draftIssueSchema) }),
    z.object({ status: z.literal('harness'), reason: z.string().min(1) }),
    z.object({ status: z.literal('refused'), reason: z.string().min(1) }),
    z.object({ status: z.literal('stopped') }),
    z.object({ status: z.literal('failed'), reason: z.string().min(1), issues: z.array(draftIssueSchema) }),
    z.object({ status: z.literal('unknown') }),
  ]),
  'project',
  'write',
)

/** "Stop" of the dialog: ends the draft `draftId`; false when none runs under it. */
export const projectsConnectStop = invokeChannel('projects.connect.stop', z.object({ draftId: z.string().min(1).max(100) }), z.object({ stopped: z.boolean() }), 'project', 'write')

/** Step 5: the problems of an edited draft (`bin/project-connect --check`); writes nothing. */
export const projectsConnectCheck = invokeChannel('projects.connect.check', z.object({ draft: profileDraftSchema }), z.object({ issues: z.array(draftIssueSchema) }), 'project', 'write')

/**
 * Step 6, "Connect": bin/project-connect writes the Profile and the gate registry entries, then the
 * folder is added to the list and becomes active (`added`; `notice` names a skipped qmd step). A
 * draft that fails the check writes nothing (`refused`); a folder the list does not take after the
 * write answers why (`rejected`). `follow` with the `writeId` of a write asked for before: how that one ends, as for
 * projects.connect.draft.
 */
export const projectsConnectWrite = invokeChannel(
  'projects.connect.write',
  z.union([
    z.object({ writeId: z.string().min(1).max(100), follow: z.literal(true) }),
    z.object({ root: z.string().min(1), draft: profileDraftSchema, vendorAccounts: newProjectAccountsSchema, writeId: z.string().min(1).max(100).optional() }),
  ]),
  z.discriminatedUnion('status', [
    addedSchema,
    z.object({ status: z.literal('refused'), issues: z.array(draftIssueSchema) }),
    z.object({ status: z.literal('rejected'), reason: z.string().min(1) }),
    z.object({ status: z.literal('unknown') }),
  ]),
  'project',
  'write',
)

/** The last action of a draft Session, sent to the window that asked for the draft. */
export const projectsConnectActivity = eventChannel('projects.connect.activity', z.object({ draftId: z.string(), text: z.string() }), 'project', 'read')

// ── the GitHub account of a new Project (worfy-harness ticket 25) ─────────────────
//
// The form of "Add project" reads the accounts gh knows for the hosts of the folder's `origin`
// remotes and the write access of each account to every such repository
// (projects.connect.accounts, src/main/github/accounts.ts). The chosen account and the finish its
// access allows go into the draft (withGithubAccount) and are written with it on "Connect". A sign-in
// runs `gh auth login` in a terminal inside the dialog (projects.connect.signIn and the channels
// after it): the user answers gh there, worfy types nothing into it. The accounts are `project`, as
// the steps above; the sign-in is `local`, so a Linked machine never signs gh in here: on a Linked
// machine the step only reads the accounts (decided without the owner, to confirm).

export const workflowFinishSchema = z.enum(['pr-green-ci', 'local-green'])
export type WorkflowFinish = z.output<typeof workflowFinishSchema>

/** An account of `gh auth status --json hosts`, with its write access to the folder's repositories. */
export const githubAccountSchema = z.object({
  login: z.string().min(1),
  host: z.string().min(1),
  /** The account gh uses for its host now. */
  active: z.boolean(),
  /** gh's own word for the login: `success`, `error`, `timeout`. */
  state: z.string(),
  /** Write access to every repository with a GitHub origin. */
  push: z.boolean(),
  /** `pr-green-ci` with write access everywhere, else `local-green` (ADR-0045). */
  finish: workflowFinishSchema,
  /** Why the finish is local: the repositories without write access; null with access everywhere. */
  reason: z.string().nullable(),
})
export type GithubAccount = z.output<typeof githubAccountSchema>

/** A repository of the folder whose `origin` is on a GitHub host: `owner/repo`. */
export const githubRepoSchema = z.object({ name: z.string().min(1), host: z.string().min(1), slug: z.string().min(1) })

/**
 * The GitHub account step: the accounts of the hosts with their access and the one chosen by
 * default (`selected`: the active account with write access, else the first with it, else none);
 * no `origin` on a GitHub host (`no-origin`); no gh (`no-gh`); gh failing otherwise (`failed`).
 * Without accounts the Project has none (`github.account: null`) and the local finish.
 */
export const githubAccountsStepSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('accounts'),
    repos: z.array(githubRepoSchema),
    /** Repositories of a multi-repo folder without an origin on a GitHub host, by name. */
    skipped: z.array(z.string()),
    accounts: z.array(githubAccountSchema),
    selected: z.string().nullable(),
  }),
  z.object({ status: z.literal('no-origin'), reason: z.string().min(1) }),
  z.object({ status: z.literal('no-gh'), reason: z.string().min(1) }),
  z.object({ status: z.literal('failed'), reason: z.string().min(1) }),
])
export type GithubAccountsStep = z.output<typeof githubAccountsStepSchema>

/** What the account step puts into the draft. */
export interface GithubChoice {
  account: string | null
  finish: WorkflowFinish
}

/**
 * The choice for `login` (null: "No account"): the account and the finish its access allows. An
 * account the step does not list, "No account" and every step without accounts give no account
 * and the local finish: nobody checked the access then.
 */
export function githubChoice(step: GithubAccountsStep, login: string | null): GithubChoice {
  const account = step.status === 'accounts' && login !== null ? step.accounts.find((each) => each.login === login) : undefined
  return account === undefined ? { account: null, finish: 'local-green' } : { account: account.login, finish: account.finish }
}

const recordOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {})

/** The draft with `github.account` and `workflow.finish` of the choice; every other field as it was. */
export function withGithubAccount(draft: ProfileDraft, choice: GithubChoice): ProfileDraft {
  const profile = { ...draft.profile }
  profile.github = { ...recordOf(profile.github), account: choice.account }
  profile.workflow = { ...recordOf(profile.workflow), finish: choice.finish }
  return { ...draft, profile }
}

/** The account step of the folder `root` (main inspects it again); reads gh, writes nothing. */
export const projectsConnectAccounts = invokeChannel('projects.connect.accounts', z.object({ root: z.string().min(1) }), githubAccountsStepSchema, 'project', 'write')

const signInRef = { signInId: z.string().min(1).max(100) }
const signInCells = z.number().int().positive().max(10_000)

/**
 * Why "Sign in with gh" does not start (worfy-auth-check ticket 07): GH_TOKEN or GITHUB_TOKEN in the environment worfy
 * runs gh with overrides every account gh stores. `variables` — their names; `command` — what removes them, for the
 * platform; `why` — the sentence the step shows. Never a value.
 */
export const signInBlockSchema = z.object({ variables: z.array(z.enum(['GH_TOKEN', 'GITHUB_TOKEN'])).min(1), command: z.string(), why: z.string() })
export type SignInBlock = z.infer<typeof signInBlockSchema>

/**
 * "Sign in with gh": main runs `gh auth login` — the same gh worfy runs — in a pseudo-terminal of
 * its own, not in a Project's shell (there is no Project yet), and answers with the output so far.
 * Opening a running sign-in attaches to it. Its output and exit come on the events below. With a
 * token variable in gh's environment nothing starts: the answer carries `blocked` (SignInBlock),
 * with an empty replay and no exit.
 */
export const projectsConnectSignIn = invokeChannel(
  'projects.connect.signIn',
  z.object({ ...signInRef, cols: signInCells, rows: signInCells }),
  z.object({
    blocked: signInBlockSchema.optional(),
    replay: z.string(),
    end: z.number().int().nonnegative(),
    /** The sizes of the pty `replay` came at, as `terminal.open` answers them (worfy-windows ticket 89). */
    sizes: z.array(replaySizeSchema).optional(),
    exited: z.object({ exitCode: z.number().int(), signal: z.number().int().nullable() }).nullable(),
  }).superRefine(sizesInOrder),
  'local',
)

/**
 * Keys the user typed into the sign-in terminal, or (`reply: true`) an answer of its xterm.js to gh.
 * main answers gh's requests whose answer does not depend on the view itself and drops a marked
 * answer to them, as on `terminal.input` (worfy-windows tickets 39 and 68).
 */
export const projectsConnectSignInInput = invokeChannel(
  'projects.connect.signInInput',
  z.object({ ...signInRef, data: z.string().min(1).max(100_000), reply: z.boolean().optional() }),
  z.void(),
  'local',
)

/** The size of the sign-in terminal's view. */
export const projectsConnectSignInResize = invokeChannel('projects.connect.signInResize', z.object({ ...signInRef, cols: signInCells, rows: signInCells }), z.void(), 'local')

/** Ends the sign-in (the dialog closed it); ending one that is not running is not an error. */
export const projectsConnectSignInClose = invokeChannel('projects.connect.signInClose', z.object(signInRef), z.void(), 'local')

export const projectsConnectSignInOutput = eventChannel('projects.connect.signInOutput', z.object({ ...signInRef, data: z.string(), end: z.number().int().nonnegative() }), 'local')

/** `gh auth login` ended: the step reads the accounts again. */
export const projectsConnectSignInExit = eventChannel(
  'projects.connect.signInExit',
  z.object({ ...signInRef, exitCode: z.number().int(), signal: z.number().int().nullable() }),
  'local',
)

declare module './channels' {
  interface IpcContract {
    'projects.pickFolder': typeof projectsPickFolder
    'projects.list': typeof projectsList
    'projects.browse': typeof projectsBrowse
    'projects.add': typeof projectsAdd
    'projects.select': typeof projectsSelect
    'projects.pause': typeof projectsPause
    'projects.remove': typeof projectsRemove
    'projects.removal.preview': typeof projectsRemovalPreview
    'projects.removeProject': typeof projectsRemoveProject
    'projects.removal.reveal': typeof projectsRemovalReveal
    'projects.settings.get': typeof projectsSettingsGet
    'projects.settings.set': typeof projectsSettingsSet
    'projects.settings.defaults': typeof projectsSettingsDefaults
    'projects.accounts.choices': typeof projectsAccountsChoices
    'projects.accounts.set': typeof projectsAccountsSet
    'projects.masking.words.get': typeof projectsMaskingWordsGet
    'projects.masking.words.set': typeof projectsMaskingWordsSet
    'projects.hold': typeof projectsHold
    'projects.changed': typeof projectsChanged
    'projects.settings.changed': typeof projectsSettingsChanged
    'projects.reviewer.get': typeof projectsReviewerGet
    'projects.reviewer.build': typeof projectsReviewerBuild
    'projects.reviewer.delete': typeof projectsReviewerDelete
    'projects.reviewer.later': typeof projectsReviewerLater
    'projects.reviewer.remind': typeof projectsReviewerRemind
    'projects.reviewer.offer': typeof projectsReviewerOffer
    'projects.reviewer.building': typeof projectsReviewerBuilding
    'projects.connect.inspect': typeof projectsConnectInspect
    'projects.connect.draft': typeof projectsConnectDraft
    'projects.connect.stop': typeof projectsConnectStop
    'projects.connect.check': typeof projectsConnectCheck
    'projects.connect.write': typeof projectsConnectWrite
    'projects.connect.activity': typeof projectsConnectActivity
    'projects.connect.accounts': typeof projectsConnectAccounts
    'projects.connect.signIn': typeof projectsConnectSignIn
    'projects.connect.signInInput': typeof projectsConnectSignInInput
    'projects.connect.signInResize': typeof projectsConnectSignInResize
    'projects.connect.signInClose': typeof projectsConnectSignInClose
    'projects.connect.signInOutput': typeof projectsConnectSignInOutput
    'projects.connect.signInExit': typeof projectsConnectSignInExit
  }
}

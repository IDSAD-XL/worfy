// Whether a function reads, shows something, or changes something (worfy-polish ticket 557, point 6). worfy_call runs a
// function that reads or shows at once; one that changes something waits on a card for the person's Accept.
//
// A `project` channel says it itself: its mark `read` or `write` (src/shared/ipc/channels.ts). Some carry `write` for what
// a Linked machine may see, and only read: MARKED_WRITE_READS. The other channels carry no such mark, so they count as
// changing unless they stand in one of the lists below: a new channel is safe before anybody decides on it.
// test/unit/assistant-calls-catalog.test.ts holds the lists to channels that are there. What the answer of a changing one
// says of it is in outcomes.ts.
import type { InvokeChannel } from '../../../shared/ipc/channels'

export type Effect = 'reads' | 'shows' | 'changes'

/** Channels without a mark that only read: they answer, and leave nothing behind that anybody sees. */
export const READING: ReadonlySet<string> = new Set([
  'app.version',
  'appSettings.get',
  'assistant.pair',
  'assistant.pairNotes',
  'assistant.settings',
  'autoApproval.blockedHere',
  'browser.leaving',
  'claudeHome.agentTurn',
  'claudeMemory.deletePreview',
  'claudeMemory.read',
  'diagnostics.blocks',
  'firstRun.checks',
  'firstRun.health',
  'firstRun.startup',
  'gettingStarted.state',
  'habits.list',
  'harness.codexBinary',
  'harness.codexHooks',
  'harness.state',
  'harnessMigration.offer',
  'harnessMigration.plan',
  'images.differsOnDisk',
  'images.status',
  'insights.lastDiagnosis',
  'insights.lastReport',
  'insights.state',
  'integrations.claudeAi',
  'integrations.ghOffer',
  'integrations.machine',
  'integrations.signInWay',
  'jira.list',
  'jira.openEpics',
  'jira.readings',
  'jira.show',
  'jira.sites',
  'jira.triage',
  'jira.triageOff',
  'layout.unsaved',
  'limits.open',
  'link.state',
  'link.tailscalePeers',
  'linked.state',
  'memory.pressure',
  'planPreset.read',
  'prInbox.digest',
  'prInbox.drafts',
  'prReview.check',
  'prReview.draft',
  'prReview.drafts',
  'prReview.readPull',
  'projectInstructions.list',
  'projects.removal.preview',
  'quitGrace.state',
  'schedules.nextRuns',
  'schedules.place',
  'sessionAutocompact.shellOverride',
  'sessionAutocompact.userSettings',
  'terminal.snippet.list',
  'terminalAi.state',
  // Not update.check: with «Update automatically» on it begins a build.
  'update.state',
  'update.whatsNew',
  'vendors.account',
  'vendors.accountSignIn',
  'vendors.accounts',
  'vendors.list',
  'vendors.newAccountFolder',
  'view.get',
  'viewport.get',
])

/**
 * `project` channels with the mark `write` that write nothing: the mark keeps them from a Linked machine that may only
 * view (folders of the disk, what a Browser shows), and the answer is all they are for.
 */
export const MARKED_WRITE_READS: ReadonlySet<string> = new Set(['browser.lives.list', 'browser.picture', 'projects.browse', 'projects.connect.accounts', 'projects.connect.check', 'terminal.running'])

/**
 * Channels that only show the person a place worfy itself chose: nothing to accept. Opening an address or a file the
 * model names (shell.openExternal, shell.openInEditor) is not among them: an address can carry what the model read out
 * of worfy, and a file can be a program.
 */
export const SHOWING: ReadonlySet<string> = new Set([
  'claudeMemory.reveal',
  'diagnostics.openFolder',
  'projectInstructions.open',
  'projects.removal.reveal',
  'projects.select',
  'update.showLog',
])

/** What a call of `channel` does. */
export function effectOf(channel: Pick<InvokeChannel, 'name' | 'access' | 'use'>): Effect {
  if (SHOWING.has(channel.name)) return 'shows'
  if (channel.access === 'project') return channel.use === 'read' || MARKED_WRITE_READS.has(channel.name) ? 'reads' : 'changes'
  return READING.has(channel.name) ? 'reads' : 'changes'
}

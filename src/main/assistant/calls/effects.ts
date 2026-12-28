// Whether a function reads, shows something, or changes something (worfy-polish ticket 557, point 6). worfy_call runs a
// function that reads or shows at once; one that changes something waits on a card for the person's Accept.
//
// A `project` channel says it itself: its mark `read` or `write` (src/shared/ipc/channels.ts). The other channels carry
// no such mark, so they count as changing unless they stand in one of the lists below: a new channel is safe before
// anybody decides on it. test/unit/assistant-calls-catalog.test.ts holds both lists to channels that are there.
import type { InvokeChannel } from '../../../shared/ipc/channels'

export type Effect = 'reads' | 'shows' | 'changes'

/** Channels without a mark that only read: they answer, and leave nothing behind that anybody sees. */
export const READING: ReadonlySet<string> = new Set([
  'app.version',
  'appSettings.get',
  'assistant.settings',
  'autoApproval.blockedHere',
  'claudeHome.agentTurn',
  'claudeMemory.deletePreview',
  'claudeMemory.read',
  'diagnostics.blocks',
  'firstRun.checks',
  'firstRun.health',
  'gettingStarted.state',
  'habits.list',
  'harness.codexBinary',
  'harness.state',
  'harnessMigration.offer',
  'harnessMigration.plan',
  'images.differsOnDisk',
  'images.status',
  'integrations.claudeAi',
  'integrations.ghOffer',
  'integrations.machine',
  'integrations.signInWay',
  'jira.list',
  'jira.openEpics',
  'jira.readings',
  'jira.show',
  'jira.triage',
  'jira.triageOff',
  'layout.unsaved',
  'limits.open',
  'link.tailscalePeers',
  'linked.state',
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
  'update.check',
  'update.state',
  'update.whatsNew',
  'vendors.account',
  'vendors.accounts',
  'vendors.list',
  'vendors.newAccountFolder',
  'view.get',
  'viewport.get',
])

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
  if (channel.access === 'project') return channel.use === 'read' ? 'reads' : 'changes'
  return READING.has(channel.name) ? 'reads' : 'changes'
}

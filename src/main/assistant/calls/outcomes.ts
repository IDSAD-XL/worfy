// What the answer of a function that changes something says of it (worfy-polish ticket 557): done, or not and why. A handler
// that throws has refused; many others refuse by their answer — `status: 'rejected'`, `removed: false`, an `error` — each
// in its own words, so the table below reads them function by function, beside effects.ts.
//
// - A function with no line here, and an answer its line does not know (a Linked machine of another build), is never
//   «Done»: the card says «worfy answered: …» and leaves it to the person.
// - `asks`: the handler did nothing and asks the person again, as the dialog of the window does. The change goes back on
//   its card with the question, and the next Accept puts `yes` into its input (cards.ts); the model never does (yes.ts).
// - Some handlers ask by an error (questionOf): the window reads the same words and asks over them.
//
// test/unit/assistant-calls-outcomes.test.ts walks over every function that changes something: one without a line, a line
// that does not name a word of its schema, and a line DONE for an answer that can refuse are red there.

import { INTERRUPT_ENDS, tasksWouldEnd } from '../../../shared/agent/background-tasks'
import { CANVAS_NOT_SAVED } from '../../../shared/ipc/projects'

export type Outcome =
  /** `note`: what the person should know all the same. */
  | { kind: 'done'; note: string | null }
  | { kind: 'refused'; text: string }
  /** `yes`: the fields that stand in the input once the person agrees to `text`. */
  | { kind: 'asks'; text: string; yes: Readonly<Record<string, unknown>> }
  | { kind: 'unknown'; text: string }

type Fields = Readonly<Record<string, unknown>>
/** Reads the fields of an answer, with those of the input; null for an answer it does not know. */
export type OutcomeRule = (answer: Fields, input: Fields) => Outcome | null

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const fields = (value: unknown): Fields => (isFields(value) ? value : {})
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? (value as unknown[]) : [])
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)
const names = (values: readonly unknown[]): string => values.map((each) => text(each) ?? text(fields(each).name) ?? '').filter((each) => each !== '').join(', ')

const done = (note: unknown = null): Outcome => ({ kind: 'done', note: text(note) })
const refused = (words: string): Outcome => ({ kind: 'refused', text: words })

/** The function answers what is so now, or nothing: what it refuses it refuses with an error. */
export const DONE: OutcomeRule = () => done()

/** By the word `field` has in the answer. */
const by =
  (field: string, words: Readonly<Record<string, OutcomeRule>>): OutcomeRule =>
  (answer, input) => {
    const word = String(answer[field])
    return Object.hasOwn(words, word) ? (words[word]?.(answer, input) ?? null) : null
  }

const no =
  (words: string): OutcomeRule =>
  () =>
    refused(words)
/** Refused in the words of the answer, else in these. */
const said =
  (otherwise: string): OutcomeRule =>
  ({ reason, message, error }) =>
    refused(text(reason) ?? text(message) ?? text(error) ?? otherwise)
/** Done, with what the answer adds in `field`. */
const noted =
  (field: string): OutcomeRule =>
  (answer) =>
    done(answer[field])

/** `field` true: done; false: not, by the words of the answer or these. */
const flag = (field: string, otherwise: string): OutcomeRule => by(field, { true: DONE, false: said(otherwise) })
/** Not done while `error` has words. */
const unless =
  (field: string, then: OutcomeRule = DONE): OutcomeRule =>
  (answer, input) => {
    const words = text(answer[field])
    return words === null ? then(answer, input) : refused(words)
  }

const CHANGED_SINCE = 'It changed since it was read: read it again and ask anew.'
const profileWritten = by('status', {
  saved: noted('warning'),
  moved: noted('warning'),
  conflict: no(CHANGED_SINCE),
  busy: no('Another write of the Profile is under way: try again.'),
  invalid: said('The Profile does not take it.'),
  refused: said('worfy refused it.'),
  failed: said('It failed.'),
  'too-old': no('The Harness of this Machine is too old for it: update the Harness.'),
})

/** The view of a Session, a Session Node's or the Orchestrator's. */
const session = by('state', { starting: DONE, busy: DONE, idle: DONE, needs_permission: DONE, error: said('The Session did not start.'), closed: no('The Session is closed.') })

const autopilotRuns = by('status', { running: noted('message'), waiting: noted('message'), stopped: ({ message, reason }) => refused(text(message) ?? `Autopilot does not run${text(reason) === null ? '' : `: ${String(reason)}`}.`) })
const asks = (words: string, yes: Fields): Outcome => ({ kind: 'asks', text: words, yes })
const autopilotStarts: OutcomeRule = (answer, input) => {
  const elsewhere = answer.runningElsewhere
  if (!isFields(elsewhere)) return autopilotRuns(answer, input)
  return asks(`${text(elsewhere.message) ?? 'A run of this Epic goes on elsewhere.'} Accept once more to start it here all the same.`, { override: true })
}

/** A Canvas that cannot be written: `reason`, in the words of the handler, says why and that nothing went. */
const canvasLost = (reason: string): Outcome => asks(`${reason} Accept once more to remove it all the same: what is not saved of its Canvas is lost.`, { loseCanvas: true })

/** The background tasks that end with a Session, or with an Interrupt of all its work (tasksWouldEnd): the yes is to that many of them, and to no more. */
function tasksEnd(error: string): Outcome | null {
  const count = Number(/^\d+/u.exec(error)?.[0] ?? 0)
  return [`closing it`, `a new Orchestrator Session`, INTERRUPT_ENDS].some((what) => error === tasksWouldEnd(count, what)) ? asks(`${error} Accept once more to end ${count === 1 ? 'it' : 'them'}.`, { endTasks: count }) : null
}

const linkState: OutcomeRule = noted('problem')

const jiraScreen: OutcomeRule = ({ state, epic }, input) =>
  by('kind', { ready: DONE, 'choose-site': epic === null || epic === undefined ? no('The Project reaches several Jira sites, and the user has not chosen its own: Jira was not read.') : DONE, 'no-integration': no('The Project has no Jira Integration that is on.'), failed: said('Jira was not read.') })(fields(state), input)
/** A Triage or a Research that was to begin. */
const jiraBegins: OutcomeRule = ({ run, goes, result }, input) => {
  if (isFields(run)) return by('kind', { running: DONE, waiting: () => done('It waits for you: a text of the epic reads like an instruction to an agent.'), failed: said('It failed.') })(run, input)
  if (run !== null) return null
  const why = fields(goes)
  return result === null || result === undefined ? refused(why.kind === 'nothing' ? (text(why.reason) ?? 'Nothing of the epic may go to a model.') : 'It did not begin.') : done()
}

/** The draft of a review or of replies: `problem` beside a draft says that it is written later, without one that it is not there. */
const draftKept: OutcomeRule = ({ draft, problem }) => (text(problem) !== null && (draft === null || draft === undefined) ? refused(String(problem)) : done(problem))

const integrationIs = (wanted: string, otherwise: string): OutcomeRule =>
  ({ status }, input) =>
    by('state', { 'signed-in': wanted === 'signed-in' ? DONE : no(otherwise), 'needs-sign-in': wanted === 'needs-sign-in' ? DONE : no(otherwise), checking: DONE, error: said(otherwise) })(fields(status), input)

const attached: OutcomeRule = ({ results }) => {
  if (!Array.isArray(results)) return null
  const lost = list(results).map(fields).filter(({ ok }) => ok !== true)
  const why = lost.map(({ name, error }) => `${text(name) ?? 'A file'}: ${text(error) ?? 'refused'}`).join('; ')
  if (results.length === 0) return refused('No file was chosen.')
  return lost.length === results.length ? refused(why) : done(why)
}

const restarts = by('outcome', { quitting: () => done('worfy restarts.'), waiting: () => done('worfy restarts once nothing works.'), cancelled: (_answer, { when }) => (when === 'cancel' ? done() : refused('You said no in the dialog.')), refused: said('worfy cannot restart now.') })

const shell: OutcomeRule = ({ pid, exited }) => {
  if (isFields(exited)) return refused(`Its shell has ended with exit code ${String(exited.exitCode)}: open it with restart.`)
  return typeof pid === 'number' ? done() : null
}

const story = by('status', { story: DONE, answer: DONE, stopped: no('It was stopped.'), unavailable: said('It cannot be made now.'), failed: said('It failed.') })

const CHECK_REFUSALS: Readonly<Record<string, string>> = {
  'not-registered': 'its duty is off, or it does not run on this Machine',
  stopped: 'the checks have not started yet',
  asleep: 'the checks wait while the Machine sleeps',
  'assistant-off': 'Assistant is off',
  'check-off': 'the check is off',
  running: 'it runs already',
  limits: 'the Limits are used up',
}

const NO_BROWSER_DRIVER = 'No Session drives this Browser.'

/** Every function that changes something and is open to the chat, by its name. */
export const OUTCOMES: Readonly<Record<string, OutcomeRule>> = {
  'acceptance.byUseAccept': ({ sent, total, refused: why }) => (why === null ? done() : text(why) === null ? null : refused(`${String(sent)} of ${String(total)} checks went to the Orchestrator, the rest did not: ${String(why)}`)),
  'acceptance.byUseNotYet': DONE,
  'acceptance.askToFix': DONE,
  'acceptance.askToPrepare': DONE,
  'actions.gateQueue': DONE,
  'actions.ownerCheck': DONE,
  'actions.ownerChecks': ({ sent, refused: left }) => {
    if (!Array.isArray(sent) || !Array.isArray(left)) return null
    const why = list(left).map(fields).map(({ epic, num, item, reason }) => `item ${String(item)} of ${String(epic)} ${String(num)}: ${String(reason)}`)
    return why.length === 0 ? done() : refused(`${sent.length} of ${sent.length + why.length} decisions went to the Orchestrator, the rest did not: ${why.join('; ')}`)
  },
  'actions.prFollow': DONE,
  'actions.prReply': DONE,
  'actions.runWave': DONE,
  'actions.shipTicket': DONE,
  'agent.answerQuestion': flag('answered', 'The question is no longer open.'),
  'agent.attach': attached,
  'agent.attachPick': attached,
  'agent.close': DONE,
  'agent.configure': DONE,
  'agent.draftImages': DONE,
  'agent.interrupt': flag('interrupted', 'No turn ran.'),
  'agent.mcpAction': unless('error'),
  'agent.mcpAllowAll': unless('error'),
  'agent.moveToBackground': unless('refused'),
  'agent.permission': flag('answered', 'The request is no longer open.'),
  'agent.queueRemove': flag('removed', 'The message was not in the queue any more.'),
  'agent.queueSend': DONE,
  'agent.restart': flag('restarted', 'The Session was not restarted.'),
  // A message that is a command of Autopilot goes to Autopilot, which may refuse it.
  'agent.send': ({ autopilot }, input) => (autopilot === undefined ? done() : by('kind', { started: noted('message'), 'after-turn': noted('message'), refused: said('Autopilot refused it.') })(fields(autopilot), input)),
  // The answer comes later, as an event (calls.ts waits for it).
  'agent.sideQuestion': unless('refused', unless('error')),
  'agent.start': DONE,
  'appSettings.set': DONE,
  'asks.answerSent': DONE,
  'asks.dismissRun': DONE,
  'assistant.checkNow': by('started', { true: DONE, false: ({ refused: why }) => refused(`The check did not start: ${CHECK_REFUSALS[String(why)] ?? 'it runs already, or Assistant is off'}.`) }),
  'assistant.configureDuty': DONE,
  'assistant.forgetRule': DONE,
  'assistant.jiraSite': DONE,
  'assistant.pauseAfter': DONE,
  'assistant.resumeDuty': DONE,
  'assistant.snooze': DONE,
  'assistant.start': DONE,
  'autoApproval.set': ({ saved, blocked }, { mode }) => {
    if (typeof saved !== 'string') return null
    const why = text(blocked)
    return saved === mode ? done(why === null ? null : `It is saved, and Off is in force in this run of worfy: ${why}.`) : refused(why ?? 'The mode stays as it was.')
  },
  'autoContinue.cancel': flag('done', 'Nothing waited to continue.'),
  'autoContinue.retryNow': flag('done', 'Nothing waited to continue.'),
  'autoContinue.set': DONE,
  'autopilot.discard': ({ status, reason, message }) => (status === 'stopped' && reason === 'discarded' ? done() : typeof status === 'string' ? refused(text(message) ?? 'The Project has no Run a restart cut off.') : null),
  'autopilot.forceStop': by('status', { stopped: DONE, running: no('The run still goes on.'), waiting: no('The run still waits.') }),
  'autopilot.include': ({ status, unknownSideEffects }, { epic, ticket }) =>
    typeof status !== 'string' ? null : list(unknownSideEffects).map(fields).some((mark) => mark.epic === epic && mark.ticket === ticket) ? refused('The Ticket still has its mark.') : done(),
  'autopilot.queue': by('status', { running: DONE, waiting: DONE, stopped: no('The run has stopped.') }),
  'autopilot.resume': autopilotRuns,
  'autopilot.start': autopilotStarts,
  'autopilot.startNow': autopilotRuns,
  'autopilot.stop': ({ status, stopping }) => (status === 'stopped' ? done() : stopping === true ? done('The run stops once the Tickets in work are finished.') : typeof status === 'string' ? refused('The run goes on.') : null),
  'bindings.remove': DONE,
  'bindings.set': DONE,
  'browser.control.hold': flag('held', 'Somebody drives the Browser by now.'),
  'browser.control.return': flag('returned', NO_BROWSER_DRIVER),
  'browser.control.take': flag('taken', NO_BROWSER_DRIVER),
  'browser.input': DONE,
  'browser.navigate': DONE,
  'browser.profiles.create': DONE,
  'browser.profiles.delete': DONE,
  'browser.profiles.update': DONE,
  'browser.wake': ({ overLimit }) => done(overLimit === true ? 'More Browsers are live now than your limit: none of the others may sleep.' : null),
  'canvasImage.add': flag('ok', 'The image was not kept.'),
  'cardApi.askFinish': ({ sent }, { send }) => (sent === true || send === false ? done() : sent === false ? refused('Nothing was sent.') : null),
  'cardApi.askPrepare': DONE,
  'cardApi.dataSet': DONE,
  'claudeHome.hideSubagents': DONE,
  'claudeHome.showSubagents': DONE,
  'claudeMemory.delete': by('outcome', { deleted: DONE, changed: no(CHANGED_SINCE), kept: said('The entry stays.') }),
  'claudeMemory.save': by('outcome', { saved: DONE, changed: no(CHANGED_SINCE) }),
  'codeStoriesSetting.set': profileWritten,
  'diagnostics.cpuProfile': ({ saved }) => (typeof saved !== 'number' ? null : saved > 0 ? done() : refused('No profile was written.')),
  'ecoMode.set': profileWritten,
  'epic.discard': DONE,
  'epic.edit': DONE,
  'epic.save': by('kind', {
    sent: ({ conflicts, notUtf8 }) => {
      const kept = [...list(conflicts), ...list(notUtf8)]
      return done(kept.length === 0 ? null : `Not sent, and kept: ${names(kept)}.`)
    },
    already: ({ files }) => asks(`The same edits were sent to the Orchestrator before: ${names(list(files))}. Accept once more to send them again.`, { again: true }),
    nothing: no('There is no edit to save.'),
    autopilot: no('Autopilot runs the Orchestrator: nothing was sent.'),
    silent: no('In Silent mode an edit is saved as it is made.'),
  }),
  'epic.undo': DONE,
  'firstRun.close': DONE,
  'firstRun.harnessClaude': DONE,
  'firstRun.run': by('outcome', { done: noted('message'), declined: no('You said no in the dialog.'), failed: said('It failed.'), confirmed: no('It goes on in the window: First run types the command into a Terminal there.') }),
  'gettingStarted.createDemo': flag('ok', 'The Demo project was not made.'),
  'gettingStarted.hintSeen': DONE,
  'gettingStarted.noticeSeen': DONE,
  'gettingStarted.removeDemo': flag('removed', 'You said no in the dialog.'),
  'gettingStarted.setCost': DONE,
  'gettingStarted.setSection': DONE,
  'habits.add': DONE,
  'habits.propose': DONE,
  'habits.remove': DONE,
  'habits.update': DONE,
  'harness.enable': unless('error'),
  'harness.install': by('outcome', {
    // «Done» of the install stands for a failed step too: the state says which.
    done: ({ status }) => {
      const state = fields(fields(status).state)
      return state.kind === 'error' ? refused(text(state.reason) ?? 'The install failed.') : done()
    },
    declined: no('You said no in the dialog.'),
    'nothing-to-do': () => done('It was up to date already.'),
  }),
  'harnessMigration.apply': by('outcome', { done: ({ restoreCommand }) => done(text(restoreCommand) === null ? null : `To take it back: ${String(restoreCommand)}`), declined: no('You said no in the dialog.'), refused: said('worfy refused it.'), failed: said('It failed.') }),
  'integrations.add': DONE,
  'integrations.addToClaudeAi': ({ way, refusal }) => (typeof way === 'string' ? done([text(refusal), 'Finish it on the page that opened: press Connect there.'].filter((each) => each !== null).join(' ')) : null),
  'integrations.cleanUp': DONE,
  'integrations.ghSignIn': integrationIs('signed-in', 'It is not signed in.'),
  'integrations.remove': by('status', {
    removed: DONE,
    confirm: ({ projects }) => asks(`Other Projects use it: ${names(list(projects))}. Accept once more to remove it from them too.`, { confirmed: true }),
  }),
  'integrations.rename': DONE,
  'integrations.setAccounts': DONE,
  'integrations.setAutopilot': DONE,
  'integrations.setEnabled': DONE,
  'integrations.setOnIn': DONE,
  'integrations.setTools': DONE,
  'integrations.signIn': DONE,
  'integrations.signInCancel': flag('cancelled', 'No sign-in went on.'),
  'integrations.signInOpenAgain': flag('opened', 'No sign-in went on.'),
  'integrations.signOut': integrationIs('needs-sign-in', 'It is still signed in.'),
  'jira.cancel': DONE,
  'jira.chooseSite': DONE,
  'jira.chooseStories': jiraBegins,
  'jira.decide': flag('kept', 'The plan changed since: nothing was kept.'),
  'jira.field': jiraScreen,
  'jira.notNow': DONE,
  'jira.open': jiraScreen,
  'jira.researchAgain': jiraBegins,
  'jira.researchStart': jiraBegins,
  'jira.startWork': jiraScreen,
  'jira.triageContinue': jiraBegins,
  'jira.triageStart': jiraBegins,
  'jira.triageStop': DONE,
  'jira.unlink': ({ state }, input) => (['no-integration', 'choose-site'].includes(String(fields(state).kind)) ? done() : jiraScreen({ state }, input)),
  'layout.apply': DONE,
  'layout.restoreBatch': DONE,
  'link.reconnect': linkState,
  'link.revoke': linkState,
  'link.setAccess': linkState,
  'link.setAddress': by('status', { saved: DONE, failed: said('The address was not kept.') }),
  'link.setKeepAwake': linkState,
  'link.setMachineAccess': linkState,
  'link.setPhoneAwake': linkState,
  'link.setTailscale': linkState,
  'memory.interrupt': flag('interrupted', 'Nothing of the Session ran.'),
  'orchestrator.newConversation': session,
  'orchestrator.open': session,
  'pinnedCard.set': DONE,
  'pipeline.write': profileWritten,
  'planPreset.apply': profileWritten,
  'prInbox.discard': unless('problem'),
  // Its `error` is of the last read of GitHub, not of the mark.
  'prInbox.markSeen': DONE,
  'prInbox.saveDraft': unless('problem'),
  'prInbox.send': ({ results }) => {
    if (!Array.isArray(results)) return null
    const each = list(results).map(fields)
    const lost = each.filter(({ outcome }) => outcome !== 'sent' && outcome !== 'already-sent')
    if (lost.length === 0) return done()
    return refused(`${lost.length} of ${each.length} ${each.length === 1 ? 'reply was' : 'replies were'} not sent: ${lost.map(({ reason, outcome }) => text(reason) ?? String(outcome)).join('; ')}`)
  },
  'prReview.agentReview': DONE,
  'prReview.deleteComment': draftKept,
  'prReview.discard': draftKept,
  'prReview.saveComment': draftKept,
  'prReview.setViewed': draftKept,
  'prReview.start': draftKept,
  'prReview.stopAgent': draftKept,
  'prReview.submit': by('outcome', { submitted: DONE, 'already-submitted': () => done('GitHub had this review already.'), refused: said('The review was not sent.'), failed: said('GitHub did not take the review.') }),
  'prSearch.forget': DONE,
  'prSearch.save': DONE,
  'product.layout': DONE,
  'profileEdit.move': profileWritten,
  'profileEdit.write': profileWritten,
  'projects.accounts.set': by('status', {
    changed: DONE,
    confirm: ({ sessions }) =>
      asks(`These Sessions run under the account of now: ${names(list(sessions))}. Accept once more to stop them and change the account.`, { stop: list(sessions).map((each) => fields(each).sessionId) }),
    autopilot: no('An Autopilot run of the Project goes on: stop it first.'),
    stopped: said('The Sessions are stopping; the account is not changed yet.'),
  }),
  'projects.add': by('status', { added: noted('notice'), rejected: said('worfy does not take this folder.') }),
  'projects.connect.draft': by('status', {
    draft: DONE,
    harness: said('The Harness is not ready.'),
    refused: said('worfy refused it.'),
    stopped: no('It was stopped.'),
    failed: said('It failed.'),
    unknown: no('worfy knows no such draft: it was started anew since.'),
  }),
  'projects.connect.inspect': by('status', { added: noted('notice'), new: () => done('The Harness does not know this folder yet: it is not added.'), rejected: said('worfy does not take this folder.') }),
  'projects.connect.stop': flag('stopped', 'Nothing ran.'),
  'projects.connect.write': by('status', {
    added: noted('notice'),
    refused: ({ issues }) => refused(list(issues).map((each) => `${String(fields(each).path)}: ${String(fields(each).message)}`).join('; ') || 'The draft has problems.'),
    rejected: said('worfy does not take this folder.'),
    unknown: no('worfy knows no such write: it was started anew since.'),
  }),
  'projects.pause': DONE,
  'projects.pickFolder': ({ path }) => (path === null ? refused('No folder was chosen.') : text(path) === null ? null : done(path)),
  'projects.remove': DONE,
  'projects.removeProject': by('status', { removed: ({ notes }) => done(names(list(notes))), refused: (answer, input) => (answer.canvasNotSaved === true ? canvasLost(text(answer.reason) ?? CANVAS_NOT_SAVED) : said('The Project stays.')(answer, input)) }),
  'projects.reviewer.build': DONE,
  'projects.reviewer.delete': by('status', { none: DONE, short: DONE, unavailable: said('The team reviewer was not deleted.'), built: no('The team reviewer is still there.') }),
  'projects.reviewer.later': DONE,
  'projects.reviewer.remind': DONE,
  'projects.settings.set': DONE,
  'quitGrace.answer': DONE,
  'quitGrace.quitNow': DONE,
  'schedules.accept': DONE,
  'schedules.create': DONE,
  'schedules.delete': DONE,
  'schedules.pause': DONE,
  'schedules.removeWorktree': DONE,
  'schedules.resume': DONE,
  'schedules.runNow': DONE,
  'schedules.update': DONE,
  'sessions.close': DONE,
  'sessions.fork': session,
  'sessions.new': session,
  'sessions.resume': session,
  'sessions.start': session,
  'shell.openExternal': DONE,
  'shell.openInEditor': by('outcome', { opened: DONE, revealed: () => done('worfy shows the file in its folder.'), cancelled: no('You said no in the dialog.') }),
  'stories.ask': story,
  'stories.build': story,
  'stories.make': ({ outcome }, input) => story(fields(outcome), input),
  // `kept` false: it was read before.
  'stories.markRead': DONE,
  'stories.selfCheck': DONE,
  'stories.stop': flag('stopped', 'Nothing ran.'),
  'terminal.close': DONE,
  'terminal.input': DONE,
  'terminal.open': shell,
  'terminal.snippet.close': DONE,
  'terminal.snippet.input': DONE,
  'terminal.snippet.run': DONE,
  'terminal.snippet.stop': DONE,
  'terminalAi.fix.run': flag('ok', 'It gave no command.'),
  'terminalAi.request': flag('ok', 'It gave no command.'),
  'terminalAi.request.cancel': DONE,
  'terminalAi.setSettings': DONE,
  'trash.put': DONE,
  'trash.restore': DONE,
  'update.check': ({ lastCheck }) => {
    const { result, reason } = fields(lastCheck)
    return result === 'ok' ? done() : result === 'skipped' ? refused(text(reason) ?? 'The check was skipped.') : null
  },
  'update.install': ({ build }, input) => by('phase', { building: () => done('The Update is being built.'), ready: DONE, idle: no('Nothing is being built.'), failed: said('The build failed.') })(fields(build), input),
  'update.restart': restarts,
  'update.rollback': restarts,
  'vendors.addAccount': DONE,
  'vendors.cancelLogin': DONE,
  'vendors.codexMcpFileStore': flag('written', 'You said no in the dialog.'),
  'vendors.confirmSignIn': DONE,
  'vendors.openSignInTerminal': shell,
  'vendors.removeAccount': by('removed', {
    true: DONE,
    false: ({ projects }) => asks(`Projects use this account: ${names(list(projects))}. Accept once more to remove it all the same.`, { confirmed: true }),
  }),
  'vendors.renameAccount': DONE,
  'vendors.startLogin': ({ command }) => (text(command) === null ? done() : refused(`You sign in yourself: run ${String(command)} in a Terminal.`)),
  'viewport.set': DONE,
}

/** Functions whose question is an error, and what a yes to it is; null for any other error. */
const QUESTIONS: Readonly<Record<string, (error: string) => Outcome | null>> = {
  'agent.close': tasksEnd,
  'agent.interrupt': tasksEnd,
  'memory.interrupt': tasksEnd,
  'orchestrator.newConversation': tasksEnd,
  'sessions.close': tasksEnd,
  'projects.remove': (error) => (error.startsWith(CANVAS_NOT_SAVED) ? canvasLost(error) : null),
}

/** The question in the error `channel` failed with, once the person may agree to it; null when it only refuses. */
export function questionOf(channel: string, error: string): Outcome | null {
  return Object.hasOwn(QUESTIONS, channel) ? (QUESTIONS[channel]?.(error) ?? null) : null
}

/** The answer itself, for the card: short, on one line. */
function answered(value: unknown): string {
  const whole = value === undefined ? 'nothing' : JSON.stringify(value)
  return whole.length > 300 ? `${whole.slice(0, 300)}…` : whole
}

/** What `value`, the answer of `channel` to `input`, says of the change. */
export function outcomeOf(channel: string, value: unknown, input: unknown): Outcome {
  const rule = Object.hasOwn(OUTCOMES, channel) ? OUTCOMES[channel] : undefined
  const answer = fields(value)
  // A refusal in an answer whose line expects none: another build answered.
  const odd = rule === DONE && (answer.ok === false || text(answer.refused) !== null)
  return (odd ? null : rule?.(answer, fields(input))) ?? { kind: 'unknown', text: `worfy answered: ${answered(value)}` }
}

/** Functions asked for their answer: the conversation gets it after Accept, as data; of any other it hears what became of it. */
export const ANSWERING: ReadonlySet<string> = new Set([
  'agent.sideQuestion',
  'cardApi.askPrepare',
  'habits.propose',
  'projects.connect.draft',
  'projects.connect.inspect',
  'projects.pickFolder',
  'stories.ask',
  'stories.build',
  'update.check',
])

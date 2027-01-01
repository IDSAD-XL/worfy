// The access mark of every IPC channel (worfy-link ticket 08): whether a Linked machine may call it.
// `link` is open always, `project` while "Linked machines can work with my Projects" is on,
// `desktop` and `local` never. The mark is a required argument of invokeChannel/eventChannel, so a
// channel without one fails `pnpm typecheck`; this test catches the rest — a mark slipped past the
// type with `as`, or a value outside the four.
import { describe, expect, it } from 'vitest'
import { CHANNEL_ACCESS, CHANNEL_USE, type ChannelAccess } from '../../src/shared/ipc/channels'

interface FoundChannel {
  file: string
  name: string
  kind: 'invoke' | 'event'
  access: unknown
  use: unknown
}

/** Every channel object a module exports: anything with `kind` invoke/event and a string `name`. */
function channelsOf(modules: Record<string, Record<string, unknown>>): FoundChannel[] {
  const found: FoundChannel[] = []
  for (const [file, exports] of Object.entries(modules)) {
    for (const value of Object.values(exports)) {
      if (typeof value !== 'object' || value === null) continue
      const candidate = value as { kind?: unknown; name?: unknown; access?: unknown; use?: unknown }
      if ((candidate.kind !== 'invoke' && candidate.kind !== 'event') || typeof candidate.name !== 'string') continue
      found.push({ file, name: candidate.name, kind: candidate.kind, access: candidate.access, use: candidate.use })
    }
  }
  return found
}

/** The channels whose mark is missing or not one of the four, as "<name> (<file>): <mark>". */
function unmarked(channels: readonly FoundChannel[]): string[] {
  return channels
    .filter((channel) => !(CHANNEL_ACCESS as readonly unknown[]).includes(channel.access))
    .map((channel) => `${channel.name} (${channel.file}): ${JSON.stringify(channel.access) ?? 'no mark'}`)
}

const domains = import.meta.glob<Record<string, unknown>>('../../src/shared/ipc/*.ts', { eager: true })
const sample = import.meta.glob<Record<string, unknown>>('../contract/ipc-sample/shared/*.ts', { eager: true })
const channels = channelsOf(domains)
const accessOf = new Map(channels.map((channel) => [channel.name, channel.access]))

describe('the access mark of IPC channels', () => {
  it('finds the channels of every domain file', () => {
    // A guard for the test itself: an empty glob would pass the check below.
    expect(Object.keys(domains).length).toBeGreaterThanOrEqual(20)
    expect(channels.length).toBeGreaterThanOrEqual(100)
    expect(accessOf.has('link.ping')).toBe(true)
  })

  it('every channel of src/shared/ipc/*.ts carries one of link, project, desktop, local', () => {
    expect(unmarked(channels)).toEqual([])
  })

  it('the sample channel domain is marked too', () => {
    const found = channelsOf(sample)
    expect(found.length).toBeGreaterThan(0)
    expect(unmarked(found)).toEqual([])
  })

  it('the check fails on a channel without a mark, or with a mark slipped past the type, and names it', () => {
    const forged = { kind: 'invoke', name: 'sample.forged', input: {}, output: {} }
    const wrong = { kind: 'event', name: 'sample.wrong', payload: {}, access: 'everyone' }
    expect(unmarked(channelsOf({ 'forged.ts': { forged, wrong } }))).toEqual(['sample.forged (forged.ts): no mark', 'sample.wrong (forged.ts): "everyone"'])
  })

  it('a channel name is declared once', () => {
    const names = channels.map((channel) => channel.name)
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([])
  })
})

describe('the Jira view (worfy-jira ticket 01)', () => {
  // A window on a Linked machine would reach its own Machine's Jira links by them: ticket 14 opens them.
  it('every channel jira.* is local', () => {
    const jira = channels.filter((channel) => channel.name.startsWith('jira.'))
    expect(jira.map((channel) => channel.name).sort()).toEqual([
      'jira.cancel',
      'jira.changed',
      'jira.chooseSite',
      'jira.chooseStories',
      'jira.decide',
      'jira.field',
      'jira.list',
      'jira.notNow',
      'jira.open',
      'jira.openEpics',
      'jira.readingChanged',
      'jira.readings',
      'jira.researchAgain',
      'jira.researchStart',
      'jira.show',
      'jira.sites',
      'jira.startWork',
      'jira.triage',
      'jira.triageChanged',
      'jira.triageContinue',
      'jira.triageOff',
      'jira.triageStart',
      'jira.triageStop',
      'jira.unlink',
    ])
    expect(jira.filter((channel) => channel.access !== 'local')).toEqual([])
  })
})

describe('the initial marks', () => {
  const marked = (access: ChannelAccess): string[] =>
    channels
      .filter((channel) => channel.access === access)
      .map((channel) => channel.name)
      .sort()

  it('link: link.ping alone', () => {
    expect(marked('link')).toEqual(['link.ping'])
  })

  it('desktop: the actions that need the desktop of the Project machine (a dialog, the OS shell)', () => {
    // shell.openExternal is `local` since worfy-link ticket 12: a link opens on the screen's machine.
    expect(marked('desktop')).toEqual(['agent.attachPick', 'projects.pickFolder', 'shell.openInEditor'])
  })

  it('local: the state of the screen machine, every other link channel, the Harness and the first run', () => {
    const local = marked('local')
    // viewport.* (worfy-link ticket 06): the Canvas camera of the screen's own machine.
    for (const name of ['projects.select', 'view.get', 'view.changed', 'notify.pending', 'notify.open', 'app.version', 'viewport.get', 'viewport.set', 'shell.openExternal']) {
      expect(local, name).toContain(name)
    }
    // A Browser's page is reached over CDP only on the Machine whose screen draws it (worfy-browser ticket 04, ADR-0078).
    expect(local).toContain('browser.page.live')
    expect(local).toContain('browser.pressing')
    // An address typed in a Browser this window draws is counted on this Machine (worfy-insights ticket 03).
    expect(local).toContain('browser.addressed')
    // A Linked machine never switches access on, links or revokes machines for the owner.
    const linkChannels = channels.map((channel) => channel.name).filter((name) => name.startsWith('link.') && name !== 'link.ping')
    expect(linkChannels.length).toBeGreaterThan(0)
    for (const name of linkChannels) expect(local, name).toContain(name)
    for (const name of channels.map((channel) => channel.name).filter((name) => /^(harness|harnessMigration|firstRun)\./.test(name))) {
      expect(local, name).toContain(name)
    }
    // The Health check report of this Machine and its changes (worfy-auth-check ticket 03).
    expect(local).toEqual(expect.arrayContaining(['firstRun.health', 'firstRun.reportChanged']))
    // "Accept by use" speaks of the days worfy was used on this Machine (worfy-guided-acceptance ticket 08).
    expect(local).toEqual(expect.arrayContaining(['acceptance.byUseAccept', 'acceptance.byUseNotYet']))
    // Several decisions at once come from a sitting on this Machine; a Linked machine sends each by actions.ownerCheck (ticket 04).
    expect(local).toContain('actions.ownerChecks')
    // The owner's answers and their words stay on this Machine until they are sent (worfy-guided-acceptance ticket 03).
    // So does the request to prepare older checks (ticket 05): it names the recipes this Machine reads.
    const sitting = ['acceptance.askToFix', 'acceptance.askToPrepare', 'acceptance.sitting.answer', 'acceptance.sitting.changed', 'acceptance.sitting.get', 'acceptance.sitting.send', 'acceptance.sitting.start', 'acceptance.sitting.takeBack']
    expect(channels.map((channel) => channel.name).filter((name) => /^acceptance\.(sitting|askTo)/.test(name)).sort()).toEqual(sitting)
    expect(local).toEqual(expect.arrayContaining(sitting))
    // The second window for a check of a screen opens on the computer the person sits at (ticket 06).
    const checkCopy = ['checkCopy.ask', 'checkCopy.asked', 'checkCopy.changed', 'checkCopy.close', 'checkCopy.get', 'checkCopy.look', 'checkCopy.open', 'checkCopy.say']
    expect(channels.map((channel) => channel.name).filter((name) => name.startsWith('checkCopy.')).sort()).toEqual(checkCopy)
    expect(local).toEqual(expect.arrayContaining(checkCopy))
  })

  // worfy-link ticket 11: "Add project" on a Linked machine runs every step of the connection on
  // that Machine, so the steps are `project` — open to a Linked machine only while access is on, and
  // the narrowest mark that lets them go there. The gh sign-in types into a terminal of the Machine
  // whose screen shows it: it stays `local`, so a Linked machine never signs gh in on this one.
  const connectSteps = [
    'projects.connect.inspect',
    'projects.connect.draft',
    'projects.connect.stop',
    'projects.connect.check',
    'projects.connect.write',
    'projects.connect.activity',
    'projects.connect.accounts',
  ]
  const signIn = [
    'projects.connect.signIn',
    'projects.connect.signInInput',
    'projects.connect.signInResize',
    'projects.connect.signInClose',
    'projects.connect.signInOutput',
    'projects.connect.signInExit',
  ]

  it('connecting a Project (worfy-harness tickets 24, 25): the steps and the GitHub accounts are `project`, the gh sign-in `local` (worfy-link ticket 11)', () => {
    const connect = channels.map((channel) => channel.name).filter((name) => name.startsWith('projects.connect.'))
    // Named, so a channel that disappears, is renamed or is added without a decision fails here too.
    expect(connect.sort()).toEqual([...connectSteps, ...signIn].sort())
    const project = marked('project')
    for (const name of connectSteps) expect(project, name).toContain(name)
    const local = marked('local')
    for (const name of signIn) expect(local, name).toContain(name)
  })

  // worfy-pipeline ticket 08: only the Machine of a Project edits its Pipeline.
  // The write is `local`, closed to a Linked machine with full access too; the read is `project`,
  // `read`, so a Linked machine's window shows that Machine's Pipeline.
  it('the Pipeline editor: pipeline.write is `local`, pipeline.read is `project` and `read` (worfy-pipeline ticket 08)', () => {
    expect(marked('local')).toContain('pipeline.write')
    const read = channels.find((channel) => channel.name === 'pipeline.read')
    expect(read?.access).toBe('project')
    expect(read?.use).toBe('read')
  })

  // "Edit profile" (worfy-polish ticket 78) as the Pipeline editor: a Linked machine with full access reads a
  // Profile and its check, and never writes it — its commands are the ones the gate runs on this Machine.
  it('Edit profile: profileEdit.write is `local`, profileEdit.read and profileEdit.check are `project` and `read`', () => {
    expect(marked('local')).toContain('profileEdit.write')
    for (const name of ['profileEdit.read', 'profileEdit.check']) {
      const channel = channels.find((each) => each.name === name)
      expect(channel?.access, name).toBe('project')
      expect(channel?.use, name).toBe('read')
    }
  })

  // worfy-assistant ticket 18 (spec, two machines; boundary 5): each Machine's Assistant acts only in its own Projects.
  // A Linked machine reads what waits here, and every other channel of the Assistant stays on this Machine.
  it('the Assistant: assistant.waiting is `project` and `read`, every other assistant channel `local`', () => {
    const assistant = channels.filter((channel) => channel.name.startsWith('assistant.'))
    expect(assistant.length).toBeGreaterThan(5)
    for (const channel of assistant) {
      if (channel.name === 'assistant.waiting') expect([channel.access, channel.use], channel.name).toEqual(['project', 'read'])
      else expect(channel.access, channel.name).toBe('local')
    }
  })

  // worfy-assistant-home ticket 02: with read-only access the pair's Assistant sees the items here and changes none.
  // Ticket 04: its duties go into force here and it acts here with full access only.
  it('one Assistant for two machines: what is read and its events are `project` and `read`, a mark, a click, the duties and the action `project` and `write`', () => {
    const home = Object.fromEntries(channels.filter((channel) => channel.name.startsWith('assistantHome.')).map((channel) => [channel.name, [channel.kind, channel.access, channel.use]]))
    expect(home).toEqual({
      'assistantHome.items': ['invoke', 'project', 'read'],
      'assistantHome.itemsChanged': ['event', 'project', 'read'],
      'assistantHome.mark': ['invoke', 'project', 'write'],
      // Ticket 03: the Assistant's screen on the other Machine, and a click there.
      'assistantHome.open': ['invoke', 'project', 'read'],
      'assistantHome.steps': ['invoke', 'project', 'read'],
      'assistantHome.changed': ['event', 'project', 'read'],
      'assistantHome.do': ['invoke', 'project', 'write'],
      // Ticket 07: the one notification of an item comes with read-only access too, as those of Sessions do.
      'assistantHome.tell': ['invoke', 'project', 'read'],
      'assistantHome.serve': ['invoke', 'project', 'write'],
      'assistantHome.act': ['invoke', 'project', 'write'],
      // Ticket 06: the workflow, the PRs, the runs and the tail of a Session, masked; read-only access is enough.
      'assistantHome.read': ['invoke', 'project', 'read'],
      // Ticket 05: Full access is the consent to share, to move and to part; what moves and the settings are only read.
      'assistantHome.join': ['invoke', 'project', 'write'],
      'assistantHome.yield': ['invoke', 'project', 'write'],
      'assistantHome.separate': ['invoke', 'project', 'write'],
      'assistantHome.set': ['invoke', 'project', 'read'],
      'assistantHome.settings': ['invoke', 'project', 'read'],
      // A sentence for the screen: a move away needs no Full access there.
      'assistantHome.stuck': ['invoke', 'project', 'read'],
    })
  })

  // worfy-schedules ticket 03 (Q17 of the grilling, Q3 of the spec): a Linked machine reads the Schedules and pauses one
  // with full access; it makes, changes, accepts, resumes, deletes and runs none.
  it('the Schedules: list, history and the event of a change are `project` and `read`, pause `project` and `write`, every other schedules channel `local`', () => {
    const schedules = Object.fromEntries(channels.filter((channel) => channel.name.startsWith('schedules.')).map((channel) => [channel.name, [channel.access, channel.use]]))
    expect(schedules).toEqual({
      'schedules.list': ['project', 'read'],
      'schedules.changed': ['project', 'read'],
      'schedules.history': ['project', 'read'],
      'schedules.pause': ['project', 'write'],
      'schedules.create': ['local', null],
      'schedules.update': ['local', null],
      'schedules.accept': ['local', null],
      'schedules.resume': ['local', null],
      'schedules.delete': ['local', null],
      'schedules.runNow': ['local', null],
      // worfy-polish 218: Remove worktree deletes a folder of the Project, so only a window of this Machine.
      'schedules.removeWorktree': ['local', null],
      // worfy-schedules ticket 08: the dates of the editor, which a Linked machine does not open.
      'schedules.nextRuns': ['local', null],
      // worfy-polish 343: where a run of a Project would work, for the same editor.
      'schedules.place': ['local', null],
    })
  })

  // worfy-mobile ticket 21: a Linked machine sees the Limits and has no channel that writes them.
  it('the Limits: limits.open and limits.changed are `project` and `read`, and the domain has no other channel', () => {
    const limits = Object.fromEntries(channels.filter((channel) => channel.name.startsWith('limits.')).map((channel) => [channel.name, [channel.kind, channel.access, channel.use]]))
    expect(limits).toEqual({
      'limits.open': ['invoke', 'project', 'read'],
      'limits.changed': ['event', 'project', 'read'],
    })
  })

  // worfy-mobile ticket 17: a phone alone is answered (src/main/ipc/home.ts, test/contract/link-home.test.ts).
  it('the Projects of a phone: home.watch, home.unwatch and home.pushed are `project` and `read`, and the domain has no other channel', () => {
    const home = Object.fromEntries(channels.filter((channel) => channel.name.startsWith('home.')).map((channel) => [channel.name, [channel.kind, channel.access, channel.use]]))
    expect(home).toEqual({
      'home.watch': ['invoke', 'project', 'read'],
      'home.unwatch': ['invoke', 'project', 'read'],
      'home.pushed': ['event', 'project', 'read'],
    })
  })

  // worfy-polish ticket 208: Run at a code block runs a command with the owner's rights, so only a window of this Machine.
  it('Run at a code block: every terminal.snippet channel and event is `local`', () => {
    const snippet = channels.filter((channel) => channel.name.startsWith('terminal.snippet.'))
    expect(snippet.map((channel) => channel.name).sort()).toEqual(['attach', 'changed', 'close', 'input', 'list', 'output', 'resize', 'run', 'stop'].map((name) => `terminal.snippet.${name}`))
    for (const channel of snippet) expect([channel.access, channel.use], channel.name).toEqual(['local', null])
  })

  // worfy-insights ticket 05: a window on a Project of a Linked machine speaks of the reports of its own Machine.
  it('the daily Reports: every insights channel and event is `local`', () => {
    const insights = channels.filter((channel) => channel.name.startsWith('insights.'))
    expect(insights.map((channel) => channel.name).sort()).toEqual(['changed', 'fixed', 'fixedChanged', 'fixedShown', 'lastDiagnosis', 'lastReport', 'state', 'tell', 'told', 'turn', 'week.changed', 'week.has', 'week.read', 'week.setKey'].map((name) => `insights.${name}`))
    for (const channel of insights) expect([channel.access, channel.use], channel.name).toEqual(['local', null])
  })

  it('projects.browse is `project`: the folders of a Linked machine, only while access is on (worfy-link ticket 11)', () => {
    expect(marked('project')).toContain('projects.browse')
  })

  it('no channel of the shell domain, and no dialog, is open to a Linked machine', () => {
    for (const channel of channels) {
      // `desktop` or `local` (shell.openExternal, worfy-link ticket 12): both are closed to a Linked machine.
      if (channel.name.startsWith('shell.')) expect(['desktop', 'local'], channel.name).toContain(channel.access)
    }
  })

  it('project: the work with Projects, including what starts processes (Sessions, Terminal, Autopilot)', () => {
    const project = marked('project')
    for (const name of ['projects.list', 'layout.apply', 'layout.changed', 'agent.start', 'terminal.open', 'terminal.output', 'terminal.takeSize', 'terminal.started', 'autopilot.start', 'workflow.open', 'docs.open', 'claudeHome.sessions', 'bindings.get', 'cards.get', 'cardApi.dataGet', 'cardApi.dataSet', 'trash.put', 'projects.changed']) {
      expect(project, name).toContain(name)
    }
  })
})

// worfy-link ticket 18 (ADR-0066): every `project` channel is marked `read` or `write`; a Linked
// machine with read-only access reaches the `read` ones only. The mark is a required argument of a
// `project` channel, so one without it fails `pnpm typecheck`. Both lists are named here: a new
// `project` channel, or one whose mark changed, fails this test until it is decided on here.
describe('the read-or-write mark of `project` channels', () => {
  /** Changes nothing, starts or stops nothing, sends nothing into a Session or a Terminal. */
  const READ_CALLS = [
    // The checks that wait for the owner in every Project (worfy-acceptance ticket 01): the Ticket files as the workflow hub read them.
    'acceptance.get',
    'actions.launches',
    // What a Session's Vendor can do, for its pickers and slash menu (worfy-multi-vendor ticket 25).
    'agent.capabilities',
    'agent.commands',
    'agent.controls',
    // Which Sessions the caller hears (worfy-mobile ticket 18): it narrows its own events and touches nobody else's.
    'agent.follow',
    'agent.list',
    // The MCP servers of a Session and how each one is (worfy-mcp-live ticket 02): reading, as the Session's events.
    'agent.mcp',
    'agent.models',
    // The open permission and question requests, for a window that did not see them go out (worfy-product-session ticket 30).
    'agent.requests',
    // The Asks of a Project (worfy-project-panel ticket 04): the list the hub of Asks built from what main already holds.
    'asks.get',
    // What waits in the Projects of this Machine, as its Assistant's section shows it (worfy-assistant ticket 18): the
    // Linked machine's Assistant shows it read-only; nothing in it acts.
    'assistant.waiting',
    // The items of the Projects of this Machine for the Assistant of its pair (worfy-assistant-home ticket 02); the handler
    // answers the other Machine of the pair alone.
    'assistantHome.items',
    // The Assistant's screen for the other Machine of its pair (worfy-assistant-home ticket 03), which alone is answered.
    'assistantHome.open',
    // What worfy-app of the pair's Assistant reads in a Project (worfy-assistant-home ticket 06), masked, for that Machine alone.
    'assistantHome.read',
    // What moves with the pair's Assistant, for its new home, and its settings (worfy-assistant-home ticket 05).
    'assistantHome.set',
    'assistantHome.settings',
    'assistantHome.steps',
    // Why it could not take what moves (worfy-assistant-home ticket 05).
    'assistantHome.stuck',
    // A system notification of the pair's Assistant (worfy-assistant-home ticket 07): shown to the person, nothing changes.
    'assistantHome.tell',
    // The Orchestrator modes of a Project (worfy-retry ticket 13): a read-only screen sees them in the Modes menu.
    'autoApproval.read',
    'autoContinue.read',
    // What the Orchestrator waits for to be continued, for the countdown over its field (worfy-retry ticket 07).
    'autoContinue.wait',
    'autopilot.state',
    // The estimate of a Wave's share of the week, read from the run journals (worfy-throughput ticket 40).
    'autopilot.estimate',
    // The facts of the Start Autopilot window (worfy-autopilot-queue ticket 09): a read-only screen reads, the start stays write.
    'autopilot.prepare',
    'bindings.get',
    'bindings.signals',
    'bindings.unwatchSignals',
    'bindings.watchSignals',
    // The Browser profiles of a Project: a read-only screen shows a frame's profile name (worfy-browser ticket 03).
    'browser.profiles.list',
    // Who drives each Browser (worfy-browser ticket 04): a read-only screen shows «Claude is driving» too.
    'browser.control.list',
    'cardApi.dataGet',
    'cards.file',
    'cards.get',
    // The diff of a Ticket, read from git with no write into the repository (worfy-changes-view ticket 02, ADR-0110).
    'changes.commits',
    'changes.file',
    'changes.list',
    'changes.scopes',
    // The list «To» of the comments on lines: the Layout, the Bindings and the transcripts' times (worfy-changes-view
    // ticket 05).
    'changes.targets',
    // Read-only git and gh: the owner counts them as reading (answer 3).
    'checks.get',
    'checks.unwatch',
    'checks.watch',
    'checks.repos',
    'claudeHome.close',
    // The Subagent entries hidden with «Hide» (worfy-polish ticket 45): a list of ids, as the tree itself.
    'claudeHome.hiddenSubagents',
    'claudeHome.cancelTranscript',
    'claudeHome.live',
    'claudeHome.unwatchLive',
    'claudeHome.unwatchSubagents',
    'claudeHome.watchLive',
    'claudeHome.watchSubagents',
    'claudeHome.search',
    'claudeHome.sessions',
    'claudeHome.subagentTranscript',
    'claudeHome.subagents',
    // Transcripts, Session events and notifications are reading (answer 2): they may show a secret.
    'claudeHome.transcript',
    // Find in the part of a transcript a view has not read yet (worfy-ui ticket 26): reading, as the transcript itself.
    'claudeHome.transcriptFind',
    // The ADRs of a Project read once, with no watcher (worfy-polish ticket 99): reading, as docs.read.
    'docs.adrs',
    'docs.close',
    // Opening the watcher of a Project's docs lets main sync the HANDOFF Node with the file, as it
    // does for its own active Project: the caller changes nothing.
    'docs.open',
    'docs.read',
    'ecoMode.read',
    // The Epic overview (worfy-epic-overview ticket 04): the spec, the Tickets and the materials are read, as tickets.read;
    // the watch of an open overview only reports changes. A picture of the materials is read the same way (ticket 07).
    'epic.image',
    'epic.material',
    'epic.read',
    'epic.unwatch',
    'epic.watch',
    // The summary of an Epic's returns (worfy-ticket-path ticket 06): paths read with gh and git, nothing written.
    'epicReturns.read',
    // The switch "Code stories for PRs" reads the Profile through bin/profile-set --read (worfy-code-stories ticket 03), as ecoMode.read.
    'codeStoriesSetting.read',
    // The Integrations of the Machine and how the Project uses them, and their status: no secret in either (worfy-integrations ticket 03).
    'integrations.list',
    'integrations.signInFollow',
    'integrations.status',
    // The service's tool list for the row's price and Test: it asks the service, and over the link keeps nothing (worfy-integrations ticket 08).
    'integrations.tools',
    // Read-only gh, as checks.get: the cross-machine gate queue (worfy-windows ticket 17).
    'gateQueue.get',
    // The Projects of the computer in one masked answer for a phone (worfy-mobile ticket 17): what the calls of each Project read.
    'home.unwatch',
    'home.watch',
    // A stored image for the window of a Linked machine that shows it (worfy-canvas ticket 24): reading, as cards.file.
    'images.file',
    // The candidates of «Archive finished sessions now»: the registry and the transcripts are read;
    // the screen sends the archive itself through layout.apply (worfy-canvas ticket 08).
    'layout.archiveCandidates',
    'layout.get',
    // The batches of the archive timer a window missed while its page loaded: what layout.archived tells.
    'layout.recentBatches',
    // Where the Limits of a Project went (worfy-limits-ledger ticket 07): the transcripts, the Journals, limits.json
    // and usage.json are read; nothing is stored.
    'ledger.read',
    // What the lines before a cache loss of a Session read (worfy-limits-ledger ticket 11): the same, for one Session.
    'ledger.cache',
    // The Limits of this Machine (worfy-mobile ticket 21): a Linked machine gets a number in place of an account's label.
    'limits.open',
    'orchestrator.view',
    // The Pinned Card of a Project (worfy-results ticket 09): pinned-card.json of its data folder is read.
    'pinnedCard.get',
    // Read-only git and gh, the marks files and the e2e lock, as checks.get; subscribing and leaving count as reading.
    'pipeline.close',
    'pipeline.get',
    // The Pipeline editor reads the Profile's Pipeline through bin/profile-set --read (worfy-pipeline ticket 08).
    'pipeline.read',
    // One Product Session topic, as docs.read: the map, its Tickets and the Mind map are read (worfy-product-session ticket 05).
    'product.topic',
    // The share of accepted advice: every topic's mind-map.json and the critic's reviews are read (worfy-product-session ticket 14).
    'product.share',
    // The PR inbox of a Project as main last read it (worfy-pr-inbox ticket 02): read-only gh, as checks.get.
    'prInbox.get',
    // The PR search (worfy-pr-review ticket 04): read-only gh as the Project's account, and the saved searches read.
    'prSearch.pull',
    'prSearch.run',
    'prSearch.saved',
    // "Edit profile" (worfy-polish ticket 78): the Profile's fields through bin/profile-set --read and --check, which write nothing.
    'profileEdit.check',
    'profileEdit.read',
    'projects.list',
    // The live state of every Project (worfy-polish ticket 99): the registry of live Sessions, the PR inbox and the Stages as main last read them.
    'projectPulse.get',
    // The team reviewer of a Project (worfy-human-review ticket 09): meta.json of the Profile's private folder is read.
    'projects.reviewer.get',
    'projects.settings.defaults',
    'projects.settings.get',
    // The Vendor accounts of the Machine a Project can use (worfy-accounts ticket 05): labels from vendor-accounts.json.
    'projects.accounts.choices',
    // The list of a Project's Results (worfy-results ticket 03; ADR-0120, point 6): Card files, topic folders, the
    // workflow model, git history and stories.json are read. A Linked machine gets the pictures too, and their files and a
    // prototype's page with results.file (ticket 13): the Card pictures store, git objects and the topic folder are read.
    'results.close',
    'results.file',
    'results.get',
    // The Runs of a Project and a Run's timeline, read on the Machine where it ran (worfy-flight-recorder
    // ticket 17): the Journals, transcripts and gate logs are read; «Retry» only reads gh again, as checks.get.
    'runs.close',
    'runs.list',
    'runs.open',
    'runs.retry',
    // The Schedules of the Machine and the runs of one (worfy-schedules ticket 03; Q17): files of worfy are read.
    'schedules.history',
    'schedules.list',
    // What a new Session can run on (worfy-mobile ticket 20): the models a live Session lists, as agent.models, and the Vendors below.
    'sessions.models',
    'sessions.resumable',
    // The Vendor picker of "New session" (worfy-multi-vendor ticket 24): the settings and each Vendor's sign-in are read.
    'sessions.vendors',
    'sessions.views',
    // A Code story file, the code of its fragments from git and a story made by the button (worfy-code-stories ticket 08):
    // the Tickets root, git objects and stories.json of the Project data folder are read, as tickets.read.
    // The answers to questions about lines of a story (ticket 12): stories.json is read.
    'stories.answers',
    'stories.code',
    // The screens of a story read and the answers to its "Check yourself" (ticket 13): stories.json is read.
    'stories.marks',
    'stories.read',
    // The build by the button under way of a PR or an Epic (worfy-polish 122): main's registry is read, nothing written.
    'stories.running',
    'stories.saved',
    'terminal.shells',
    'terminalAi.fix.state',
    'terminalAi.request.state',
    // The path of a Ticket (worfy-ticket-path ticket 03): read-only gh and git, the marks file; watching a Project polls
    // gh as checks.get does, and nothing is written.
    'ticketPath.close',
    'ticketPath.get',
    'ticketPath.open',
    // The text of one Ticket file, for the focused Ticket (worfy-polish ticket 33), as docs.read.
    'tickets.read',
    'trash.list',
    // The Work track of a Project over a period (worfy-work-track ticket 08): the Journals, the Harness
    // state, the transcripts and git are read; gh only reads, as checks.get. Following a Day or a Week that holds now
    // (worfy-agent-turn ticket 09) reads the same sources again on their signals.
    'workTrack.read',
    'workTrack.unwatch',
    'workTrack.watch',
    'workflow.close',
    'workflow.open',
  ]
  const WRITE_CALLS = [
    // Sends the "Process gate queue" template into the Orchestrator, as Run wave (worfy-windows ticket 17).
    'actions.gateQueue',
    // Sends the owner's decision on a manual item into the Orchestrator and keeps it as "Sent" (worfy-acceptance ticket 03).
    'actions.ownerCheck',
    // Sends the Fix checks, Resolve conflicts or Address comments template to a Session, as Draft replies (worfy-pr-follow ticket 01).
    'actions.prFollow',
    'actions.prReply',
    'actions.runWave',
    'actions.shipTicket',
    // Answers Claude Code's questions with answer options (worfy-ui ticket 17).
    'agent.answerQuestion',
    // Copies files to the Project machine's disk.
    'agent.attach',
    'agent.close',
    'agent.configure',
    // Deletes the copies of images no draft of the caller has any more (worfy-polish ticket 368): only the ones kept for it.
    'agent.draftImages',
    'agent.interrupt',
    // Reconnects an MCP server of a Session (worfy-mcp-live ticket 02): it acts on the agent's process.
    'agent.mcpAction',
    // Allow all of the servers not allowed in the Project (worfy-mcp-live ticket 09): writes the Profile, restarts the Session.
    'agent.mcpAllowAll',
    // As Interrupt (worfy-polish ticket 205): it changes what the Session's agent does.
    'agent.moveToBackground',
    'agent.permission',
    'agent.queueRemove',
    'agent.queueSend',
    // Restart of the hint line of a quiet turn (worfy-stuck-agents ticket 06): ends the agent's process and starts another.
    'agent.restart',
    'agent.send',
    // A side question (worfy-polish ticket 181): a model call in the Session's agent, so only full access asks.
    'agent.sideQuestion',
    'agent.start',
    // The record «Sent» of an answer to a Ticket of Waits for you (worfy-project-panel ticket 07): the answer went as a message.
    'asks.answerSent',
    // The Dismiss of a failed Run's Resume Ask (worfy-project-panel ticket 08): a record of the hub, as «Sent».
    'asks.dismissRun',
    // Dismiss, Snooze and Wake now of the pair's Assistant change an item here (worfy-assistant-home ticket 02).
    'assistantHome.mark',
    // A click on the Assistant's screen of the other Machine of the pair, done here (worfy-assistant-home ticket 03).
    'assistantHome.do',
    // An action of the closed list on an item here, and the duties of its home, which this Machine goes by (ticket 04).
    'assistantHome.act',
    'assistantHome.serve',
    // Shares one Assistant with this Machine, moves it from here and parts (worfy-assistant-home ticket 05).
    'assistantHome.join',
    'assistantHome.separate',
    'assistantHome.yield',
    // The Orchestrator modes (worfy-retry ticket 13): only full access changes them, on the Machine of the Project.
    'autoApproval.set',
    'autoContinue.set',
    // The countdown's buttons (worfy-retry ticket 07): Retry now sends the continuation, Cancel ends the wait or the run.
    'autoContinue.retryNow',
    'autoContinue.cancel',
    'autopilot.forceStop',
    // Adding an Epic to a Run's queue or taking one out (worfy-autopilot-queue ticket 14) changes what the Run does.
    'autopilot.queue',
    // Resume and Discard of a Run a restart cut off (worfy-continuity ticket 06): only full access, as Start Autopilot.
    'autopilot.resume',
    'autopilot.discard',
    // Checked, include of a Ticket left for Unknown side effects (worfy-continuity ticket 07): it gives the Ticket back to the Run.
    'autopilot.include',
    'autopilot.start',
    'autopilot.startNow',
    'autopilot.stop',
    'bindings.remove',
    'bindings.set',
    // Only the user makes, changes and deletes a Browser profile; deleting one erases its logins.
    'browser.profiles.create',
    'browser.profiles.delete',
    'browser.profiles.update',
    // Taking a Browser over from a Session and giving it back change what a Session may do (worfy-browser ticket 04).
    'browser.control.hold',
    'browser.control.return',
    'browser.control.take',
    // What a read-only Linked machine may not see or touch of a Browser: only its frame with the
    // profile's name (worfy-browser ticket 07, ADR-0078 item 14) — no frames, no input, no address,
    // no lives, no picture of an Asleep page, no wake, no report of a screen.
    'browser.frames.watch',
    'browser.input',
    'browser.lives.list',
    'browser.navigate',
    'browser.picture',
    'browser.screen',
    'browser.wake',
    'cardApi.askFinish',
    'cardApi.askPrepare',
    'cardApi.dataSet',
    // Hiding Subagent entries and showing them again write the Project's data folder (worfy-polish ticket 45).
    'claudeHome.hideSubagents',
    'claudeHome.showSubagents',
    'ecoMode.set',
    // A person's edit of a section in the Epic overview and its Undo (worfy-epic-overview ticket 10, ADR-0123): the data
    // folder in Full mode, the file of the Workflow folder in Silent mode.
    'epic.edit',
    'epic.undo',
    'epic.discard',
    // «Save» of the Epic overview (worfy-epic-overview ticket 11): the edits go to the Orchestrator for a docs PR.
    'epic.save',
    // Writes code_stories.pr of the Project's Profile through bin/profile-set, as ecoMode.set.
    'codeStoriesSetting.set',
    // An Integration on or off in the Project, its tools filter, «Available to Autopilot», its label (worfy-integrations ticket 03).
    // Add integration, a secret and Remove are `local`: no secret crosses the link.
    'integrations.rename',
    'integrations.setAutopilot',
    'integrations.setEnabled',
    'integrations.setTools',
    // «On in» and «Accounts» of an Integration (worfy-mcp-accounts ticket 01): no secret, a Linked machine with full access changes them.
    'integrations.setAccounts',
    'integrations.setOnIn',
    // Sign in with OAuth opens its window on this Machine and answers no token (worfy-integrations ticket 05).
    'integrations.signIn',
    'integrations.signInOpenAgain',
    'integrations.signInCancel',
    // Writes an image file into the Project's data folder (worfy-canvas ticket 23).
    'canvasImage.add',
    'layout.apply',
    // The Undo of the archive toast: main restores a batch (worfy-canvas ticket 10); a read-only screen has no Undo.
    'layout.restoreBatch',
    // Starts the Orchestrator Session when there is none.
    'orchestrator.open',
    'orchestrator.newConversation',
    // Moving a Mind map node or folding its branch writes the topic's mind-map.json (worfy-product-session ticket 09).
    'product.layout',
    // Pin and Unpin of a Card (worfy-results ticket 09) write pinned-card.json; its handler refuses every call over the Link.
    'pinnedCard.set',
    'projects.add',
    // Reads the folders of the whole disk, outside every Project.
    'projects.browse',
    // The steps of "Add project": accounts and check start gh and the Harness script for a write.
    'projects.connect.accounts',
    'projects.connect.check',
    'projects.connect.draft',
    // Adds a folder already connected to the Project list.
    'projects.connect.inspect',
    'projects.connect.stop',
    'projects.connect.write',
    'projects.hold',
    // Writes pr-inbox.json into the Project's data folder: what the user has seen (worfy-pr-inbox ticket 02).
    'prInbox.markSeen',
    // Write and remove a search in pr-searches.json of the Project's data folder (worfy-pr-review ticket 04).
    'prSearch.forget',
    'prSearch.save',
    // Pauses a Project or lifts its pause (worfy-polish ticket 183).
    'projects.pause',
    'projects.remove',
    // The team reviewer (worfy-human-review ticket 09): Build starts a Session, Delete erases the private
    // folder, Later writes the Project's settings, and so does a due reminder to update it (ticket 10).
    'projects.reviewer.build',
    'projects.reviewer.delete',
    'projects.reviewer.later',
    'projects.reviewer.remind',
    'projects.settings.set',
    // Moves a Project to another Vendor account (worfy-accounts ticket 05): stops its running Sessions, writes its settings.
    'projects.accounts.set',
    // Pauses a Schedule (worfy-schedules ticket 03; Q3 of the spec): the one change of it a Linked machine makes.
    'schedules.pause',
    'sessions.close',
    'sessions.new',
    'sessions.resume',
    'sessions.fork',
    'sessions.start',
    // Starts and stops the invisible request of a Code story on the Project's Vendor (worfy-code-stories ticket 04), as the draft of a profile.
    // A question about lines of a story (ticket 12): the same invisible request, and its answer is written to stories.json.
    'stories.ask',
    'stories.build',
    // A screen of a story read, or an answer to its "Check yourself" (ticket 13): written to stories.json.
    'stories.markRead',
    'stories.selfCheck',
    // Builds a Code story by the button and keeps it in the Project's data folder (worfy-code-stories ticket 11).
    'stories.make',
    'stories.stop',
    'terminal.close',
    // Reads the command a Terminal runs, before it is closed (worfy-polish ticket 562): for a screen that may close it.
    'terminal.running',
    'terminal.input',
    // Starts the shell when it does not run.
    'terminal.open',
    'terminal.resize',
    'terminal.takeSize',
    'terminalAi.fix.run',
    'terminalAi.request',
    'terminalAi.request.cancel',
    'trash.put',
    'trash.restore',
  ]
  /** Every event is reading but the output of a Terminal (answer 2), and the frames and lives of a Browser (worfy-browser ticket 07, ADR-0078 item 14). */
  const WRITE_EVENTS = ['browser.frame', 'browser.lives.changed', 'terminal.output']

  const project = channels.filter((channel) => channel.access === 'project')
  const named = (kind: 'invoke' | 'event', use: string): string[] =>
    project
      .filter((channel) => channel.kind === kind && channel.use === use)
      .map((channel) => channel.name)
      .sort()

  it('every `project` channel is marked read or write; no other channel carries the mark', () => {
    expect(project.length).toBeGreaterThanOrEqual(100)
    expect(project.filter((channel) => !(CHANNEL_USE as readonly unknown[]).includes(channel.use)).map((channel) => `${channel.name}: ${JSON.stringify(channel.use) ?? 'no mark'}`)).toEqual([])
    expect(channels.filter((channel) => channel.access !== 'project' && channel.use !== null).map((channel) => channel.name)).toEqual([])
  })

  it('a `project` channel named in neither list fails here, by name', () => {
    const decided = new Set([...READ_CALLS, ...WRITE_CALLS])
    expect(named('invoke', 'read').concat(named('invoke', 'write')).filter((name) => !decided.has(name))).toEqual([])
  })

  it('the `read` calls are exactly the ones named', () => {
    expect(named('invoke', 'read')).toEqual([...READ_CALLS].sort())
  })

  it('the `write` calls are exactly the ones named, including those whose names sound like reading', () => {
    expect(named('invoke', 'write')).toEqual([...WRITE_CALLS].sort())
  })

  it('every `project` event is `read` but Terminal output and a Browser\'s frames and lives', () => {
    expect(named('event', 'write')).toEqual(WRITE_EVENTS)
    expect(named('event', 'read').length).toBe(project.filter((channel) => channel.kind === 'event').length - WRITE_EVENTS.length)
  })
})

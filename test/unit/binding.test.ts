import { describe, expect, it } from 'vitest'
import {
  BINDING_RULES,
  bindingReason,
  bindingTargetLabel,
  bindingWorkflowOf,
  EMPTY_AGENT_SIGNALS,
  resolveBinding,
  type AgentSignals,
  type BindingRule,
  type BindingWorkflow,
} from '../../src/shared/binding/resolve'
import { BRANCHES_KEPT, emptySignalState, extendSignals } from '../../src/shared/binding/signals'
import type { WorkflowModel } from '../../src/shared/workflow/types'

// The Binding of a Session or a Subagent (ticket 16): which Ticket or Epic it works on, from the
// signals of its work, strongest first, or from the user's manual Binding.

const workflow: BindingWorkflow = {
  epics: ['worfy-mvp', 'auberge'],
  tickets: [
    { epic: 'worfy-mvp', num: 7, state: 'work' },
    { epic: 'worfy-mvp', num: 12, state: 'open' },
    { epic: 'worfy-mvp', num: 16, state: 'open' },
    { epic: 'auberge', num: 12, state: 'done' },
    { epic: 'auberge', num: 30, state: 'open' },
    { epic: 'worfy-mvp', num: 30, state: 'open' },
  ],
}

const signals = (change: Partial<AgentSignals>): AgentSignals => ({ ...EMPTY_AGENT_SIGNALS, ...change })
const claim = (epic: string, num: number) => ({ epic, num, command: `~/.claude/bin/ticket claim ${epic} ${num}` })

describe('resolveBinding: signals in order of strength', () => {
  it('a `ticket claim` beats the branch and the worktree folder', () => {
    const input = { signals: signals({ claim: claim('worfy-mvp', 12), gitBranch: 'worfy-mvp/07', cwd: '/repo/.claude/worktrees/07' }) }
    expect(resolveBinding(input, workflow)).toEqual({
      target: { kind: 'ticket', epic: 'worfy-mvp', num: 12 },
      source: 'claim',
      detail: '~/.claude/bin/ticket claim worfy-mvp 12',
    })
  })

  it('the manual Binding beats every signal', () => {
    const input = { manual: { kind: 'epic' as const, epic: 'auberge' }, signals: signals({ claim: claim('worfy-mvp', 12), gitBranch: 'worfy-mvp/07' }) }
    expect(resolveBinding(input, workflow)).toEqual({ target: { kind: 'epic', epic: 'auberge' }, source: 'manual', detail: null })
  })

  it('a launch Binding (ticket 23) is weaker than the manual one and stronger than `ticket claim`', () => {
    const launch = { kind: 'ticket' as const, epic: 'worfy-mvp', num: 16 }
    const strong = signals({ claim: claim('worfy-mvp', 12), skill: { name: 'epic-wave', args: 'auberge' }, gitBranch: 'worfy-mvp/07' })
    expect(resolveBinding({ launch, signals: strong }, workflow)).toEqual({ target: launch, source: 'launch', detail: null })
    expect(resolveBinding({ manual: { kind: 'epic', epic: 'auberge' }, launch, signals: strong }, workflow)).toEqual({ target: { kind: 'epic', epic: 'auberge' }, source: 'manual', detail: null })
    expect(resolveBinding({ launch: null, signals: strong }, workflow)?.source).toBe('claim')
    expect(BINDING_RULES.map((rule) => rule.name).slice(0, 3)).toEqual(['manual', 'launch', 'claim'])
    expect(bindingReason({ target: launch, source: 'launch', detail: null })).toBe('launched')
  })

  it('without a claim, the branch <epic>/<NN> binds, in its slug form too', () => {
    expect(resolveBinding({ signals: signals({ gitBranch: 'worfy-mvp/07' }) }, workflow)).toEqual({
      target: { kind: 'ticket', epic: 'worfy-mvp', num: 7 },
      source: 'branch',
      detail: 'worfy-mvp/07',
    })
    expect(resolveBinding({ signals: signals({ gitBranch: 'worfy-mvp/07-движок-сессий' }) }, workflow)?.target).toEqual({ kind: 'ticket', epic: 'worfy-mvp', num: 7 })
  })

  it('without a claim or a branch, the worktree folder binds; its Epic is the only one with that number', () => {
    for (const cwd of ['/repo/.claude/worktrees/07', '/repo/.claude/worktrees/07-движок-сессий', '/repo/.claude/worktrees/07/src/main']) {
      expect(resolveBinding({ signals: signals({ cwd, gitBranch: 'HEAD' }) }, workflow), cwd).toEqual({
        target: { kind: 'ticket', epic: 'worfy-mvp', num: 7 },
        source: 'worktree',
        detail: cwd.slice('/repo/'.length).replace('/src/main', ''),
      })
    }
  })

  // worfy-windows ticket 08: on Windows cwd comes with `\`.
  it('binds a Windows cwd in .claude\\worktrees\\NN, or in a folder inside it, to Ticket NN', () => {
    const windows: BindingWorkflow = { epics: ['worfy-windows'], tickets: [{ epic: 'worfy-windows', num: 5, state: 'open' }] }
    for (const cwd of ['C:\\r\\.claude\\worktrees\\05', 'C:\\r\\.claude\\worktrees\\05\\src\\main', 'C:/r/.claude/worktrees/05', 'C:\\Users\\someone\\.claude\\worfy-harness\\worktrees\\r\\05\\src']) {
      expect(resolveBinding({ signals: signals({ cwd, gitBranch: 'HEAD' }) }, windows), cwd).toMatchObject({ target: { kind: 'ticket', epic: 'worfy-windows', num: 5 }, source: 'worktree' })
    }
    expect(resolveBinding({ signals: signals({ cwd: 'C:\\r\\.claude\\worktrees\\05' }) }, windows)?.detail).toBe('.claude/worktrees/05')
    expect(resolveBinding({ signals: signals({ cwd: 'C:\\r\\.claude\\worktrees\\review-05' }) }, windows)).toBeNull()
  })

  it('a folder number two Epics share goes to the one whose Ticket is not done, and to none when both are open', () => {
    expect(resolveBinding({ signals: signals({ cwd: '/repo/.claude/worktrees/12' }) }, workflow)?.target).toEqual({ kind: 'ticket', epic: 'worfy-mvp', num: 12 })
    expect(resolveBinding({ signals: signals({ cwd: '/repo/.claude/worktrees/30' }) }, workflow)).toBeNull()
    // Without the workflow model the folder does not say which Epic.
    expect(resolveBinding({ signals: signals({ cwd: '/repo/.claude/worktrees/07' }) }, undefined)).toBeNull()
  })

  it('folders and branches that do not name a Ticket do not bind', () => {
    for (const change of [
      { cwd: '/repo', gitBranch: 'main' },
      { cwd: '/repo/.claude/worktrees/worfy-mvp-epic-53fc44', gitBranch: 'claude/worfy-mvp-epic-53fc44' },
      { cwd: '/repo/.claude/worktrees/review-12-tests', gitBranch: 'HEAD' },
    ]) {
      expect(resolveBinding({ signals: signals(change) }, workflow), JSON.stringify(change)).toBeNull()
    }
  })

  it('/ship-ticket binds to its Ticket, /epic-wave to its Epic', () => {
    expect(resolveBinding({ signals: signals({ skill: { name: 'ship-ticket', args: 'worfy-mvp 16' } }) }, workflow)).toEqual({
      target: { kind: 'ticket', epic: 'worfy-mvp', num: 16 },
      source: 'skill',
      detail: '/ship-ticket worfy-mvp 16',
    })
    expect(resolveBinding({ signals: signals({ skill: { name: 'ship-ticket', args: 'worfy-mvp/07' } }) }, workflow)?.target).toEqual({ kind: 'ticket', epic: 'worfy-mvp', num: 7 })
    expect(resolveBinding({ signals: signals({ skill: { name: 'ship-ticket', args: '16' } }) }, workflow)?.target).toEqual({ kind: 'ticket', epic: 'worfy-mvp', num: 16 })
    expect(resolveBinding({ signals: signals({ skill: { name: 'epic-wave', args: 'волна 9 эпика worfy-mvp' } }) }, workflow)).toEqual({
      target: { kind: 'epic', epic: 'worfy-mvp' },
      source: 'skill',
      detail: '/epic-wave волна 9 эпика worfy-mvp',
    })
    // Without the workflow model, the last word that can be an Epic's name.
    expect(resolveBinding({ signals: signals({ skill: { name: 'epic-wave', args: 'wave 2 of auberge' } }) }, undefined)?.target).toEqual({ kind: 'epic', epic: 'auberge' })
    expect(resolveBinding({ signals: signals({ skill: { name: 'epic-wave', args: 'волна 2' } }) }, workflow)).toBeNull()
    // The text the Run wave default sends since ticket 30: the Wave's Tickets, then the Epic.
    expect(resolveBinding({ signals: signals({ skill: { name: 'epic-wave', args: 'Ticket-ы 11, 23 эпика worfy-mvp' } }) }, workflow)).toEqual({
      target: { kind: 'epic', epic: 'worfy-mvp' },
      source: 'skill',
      detail: '/epic-wave Ticket-ы 11, 23 эпика worfy-mvp',
    })
    expect(resolveBinding({ signals: signals({ skill: { name: 'epic-wave', args: 'Ticket-ы 11, 23 эпика worfy-mvp' } }) }, undefined)?.target).toEqual({ kind: 'epic', epic: 'worfy-mvp' })
  })

  it('/epic-wave beats the branch and the worktree folder: the Orchestrator is bound to the Epic whatever its checkout holds', () => {
    // The Orchestrator's checkout often holds a Ticket's branch it does not work on (merges, checks).
    const wave = { skill: { name: 'epic-wave' as const, args: 'worfy-mvp' } }
    expect(resolveBinding({ signals: signals({ ...wave, gitBranch: 'worfy-mvp/16' }) }, workflow)).toEqual({ target: { kind: 'epic', epic: 'worfy-mvp' }, source: 'skill', detail: '/epic-wave worfy-mvp' })
    expect(resolveBinding({ signals: signals({ ...wave, cwd: '/repo/.claude/worktrees/16' }) }, workflow)?.target).toEqual({ kind: 'epic', epic: 'worfy-mvp' })
    expect(resolveBinding({ signals: signals({ ...wave, gitBranch: 'claude/worfy-mvp-epic-53fc44' }) }, workflow)?.target).toEqual({ kind: 'epic', epic: 'worfy-mvp' })
    // An /epic-wave that names no Epic of the Project leaves the branch to decide.
    expect(resolveBinding({ signals: signals({ skill: { name: 'epic-wave', args: 'волна 2' }, gitBranch: 'worfy-mvp/16' }) }, workflow)?.source).toBe('branch')
    // A claim is still stronger.
    expect(resolveBinding({ signals: signals({ ...wave, claim: claim('worfy-mvp', 7) }) }, workflow)?.source).toBe('claim')
  })

  it('a branch beats /ship-ticket: the call names the Ticket only when nothing stronger does', () => {
    expect(resolveBinding({ signals: signals({ skill: { name: 'ship-ticket', args: 'worfy-mvp 12' }, gitBranch: 'worfy-mvp/16' }) }, workflow)?.target).toEqual({ kind: 'ticket', epic: 'worfy-mvp', num: 16 })
  })

  it('a Subagent with no signals of its own is bound by the Ticket path in its task; a Session is not', () => {
    const input = { signals: signals({ task: { epic: 'worfy-mvp', num: 12 } }) }
    expect(resolveBinding({ ...input, subagent: true }, workflow)).toEqual({ target: { kind: 'ticket', epic: 'worfy-mvp', num: 12 }, source: 'task', detail: '.scratch/worfy-mvp/issues/12-…' })
    expect(resolveBinding(input, workflow)).toBeNull()
    // Its own signal wins over the task.
    expect(resolveBinding({ signals: signals({ task: { epic: 'worfy-mvp', num: 12 }, claim: claim('worfy-mvp', 16) }), subagent: true }, workflow)?.target).toEqual({
      kind: 'ticket',
      epic: 'worfy-mvp',
      num: 16,
    })
    expect(resolveBinding({ subagent: true }, workflow)).toBeNull()
    expect(resolveBinding({ signals: null, subagent: true }, workflow)).toBeNull()
  })

  it('a signal that names a Ticket the Project does not have is skipped for the next one', () => {
    const input = { signals: signals({ claim: claim('other-epic', 3), gitBranch: 'worfy-mvp/07' }) }
    expect(resolveBinding(input, workflow)?.source).toBe('branch')
    // Without the model nothing can be checked: the claim stands.
    expect(resolveBinding(input, undefined)?.target).toEqual({ kind: 'ticket', epic: 'other-epic', num: 3 })
  })

  it('a branch the workflow model names as a Ticket\'s (`Branch:`, Silent mode) binds to it; one it does not name, does not (worfy-harness ticket 23)', () => {
    const silent: BindingWorkflow = {
      epics: ['atalaya'],
      tickets: [
        { epic: 'atalaya', num: 5, state: 'work', branch: 'fix/x' },
        { epic: 'atalaya', num: 6, state: 'open', branch: null },
        { epic: 'atalaya', num: 7, state: 'open', branch: 'shared/name' },
        { epic: 'atalaya', num: 8, state: 'open', branch: 'shared/name' },
      ],
    }
    expect(resolveBinding({ signals: signals({ gitBranch: 'fix/x' }) }, silent)).toEqual({ target: { kind: 'ticket', epic: 'atalaya', num: 5 }, source: 'branch', detail: 'fix/x' })
    expect(resolveBinding({ signals: signals({ gitBranch: 'refs/heads/fix/x' }) }, silent)?.target).toEqual({ kind: 'ticket', epic: 'atalaya', num: 5 })
    expect(bindingReason(resolveBinding({ signals: signals({ gitBranch: 'fix/x' }) }, silent)!)).toBe('branch fix/x')
    // Not named by the model, or named by two Tickets: no Binding by branch.
    expect(resolveBinding({ signals: signals({ gitBranch: 'fix/y' }) }, silent)).toBeNull()
    expect(resolveBinding({ signals: signals({ gitBranch: 'shared/name' }) }, silent)).toBeNull()
    // Without the model the branch names nothing.
    expect(resolveBinding({ signals: signals({ gitBranch: 'fix/x' }) }, undefined)).toBeNull()
    // `<epic>/<NN>` binds as before.
    expect(resolveBinding({ signals: signals({ gitBranch: 'atalaya/06' }) }, silent)?.target).toEqual({ kind: 'ticket', epic: 'atalaya', num: 6 })
  })

  it('a cwd in <Harness home>/worktrees/<project>/<NN> binds like .claude/worktrees/<NN> (worfy-harness ticket 23)', () => {
    const cwd = '/Users/someone/.claude/worfy-harness/worktrees/atalaya/16/api/src'
    expect(resolveBinding({ signals: signals({ cwd, gitBranch: 'fix/unknown' }) }, workflow)).toEqual({
      target: { kind: 'ticket', epic: 'worfy-mvp', num: 16 },
      source: 'worktree',
      detail: 'worktrees/atalaya/16',
    })
    expect(resolveBinding({ signals: signals({ cwd: '/Users/someone/.claude/worfy-harness/worktrees/atalaya/review-16' }) }, workflow)).toBeNull()
    // The in-repository form is unchanged.
    expect(resolveBinding({ signals: signals({ cwd: '/repo/.claude/worktrees/16-x/src' }) }, workflow)?.target).toEqual({ kind: 'ticket', epic: 'worfy-mvp', num: 16 })
  })

  it('takes the rules as a list, so a later ticket adds one', () => {
    const always: BindingRule = { name: 'always', resolve: () => ({ target: { kind: 'epic', epic: 'auberge' }, source: 'skill', detail: 'x' }) }
    expect(resolveBinding({}, workflow, [...BINDING_RULES, always])?.target).toEqual({ kind: 'epic', epic: 'auberge' })
    expect(BINDING_RULES.map((rule) => rule.name)).toEqual(['manual', 'launch', 'claim', 'epic-wave', 'branch-or-worktree', 'ship-ticket', 'task'])
  })
})

describe('labels', () => {
  it('says why, the way the Session rail shows it', () => {
    expect(bindingReason({ target: { kind: 'ticket', epic: 'worfy-mvp', num: 7 }, source: 'branch', detail: 'worfy-mvp/07' })).toBe('branch worfy-mvp/07')
    expect(bindingReason({ target: { kind: 'ticket', epic: 'worfy-mvp', num: 7 }, source: 'worktree', detail: '.claude/worktrees/07' })).toBe('worktree .claude/worktrees/07')
    expect(bindingReason({ target: { kind: 'ticket', epic: 'worfy-mvp', num: 7 }, source: 'claim', detail: 'ticket claim worfy-mvp 07' })).toBe('ticket claim')
    expect(bindingReason({ target: { kind: 'epic', epic: 'worfy-mvp' }, source: 'manual', detail: null })).toBe('manual')
    expect(bindingReason({ target: { kind: 'epic', epic: 'worfy-mvp' }, source: 'skill', detail: '/epic-wave worfy-mvp' })).toBe('/epic-wave')
    expect(bindingReason({ target: { kind: 'ticket', epic: 'worfy-mvp', num: 7 }, source: 'task', detail: null })).toBe('task')
    expect(bindingTargetLabel({ kind: 'ticket', epic: 'worfy-mvp', num: 7 })).toBe('worfy-mvp/07')
    expect(bindingTargetLabel({ kind: 'epic', epic: 'worfy-mvp' })).toBe('worfy-mvp')
  })

  it('reads the workflow model, and none while it is missing or failed', () => {
    const model = {
      root: '/r',
      epics: [{ epic: 'e', hasSpec: true, hasMap: false, title: null }],
      tickets: [
        { epic: 'e', num: 1, state: 'open' },
        { epic: 'e', num: 2, state: 'work', branch: 'fix/x', repo: 'api' },
      ],
      error: null,
      branchErrors: [],
    } as unknown as WorkflowModel
    expect(bindingWorkflowOf(model)).toEqual({
      epics: ['e'],
      tickets: [
        { epic: 'e', num: 1, state: 'open', branch: null },
        { epic: 'e', num: 2, state: 'work', branch: 'fix/x' },
      ],
    })
    expect(bindingWorkflowOf(undefined)).toBeUndefined()
    expect(bindingWorkflowOf({ ...model, error: { code: 'failed', message: 'x' } })).toBeUndefined()
  })
})

// ── signals from transcript lines ───────────────────────────────────────────

const line = (record: Record<string, unknown>): string => JSON.stringify({ uuid: 'u', timestamp: '2026-10-05T00:00:00Z', ...record })
const bash = (command: string, extra: Record<string, unknown> = {}): string =>
  line({ type: 'assistant', cwd: '/repo', ...extra, message: { id: 'm', content: [{ type: 'tool_use', id: `t-${command.length}`, name: 'Bash', input: { command } }] } })
const userText = (text: string, extra: Record<string, unknown> = {}): string => line({ type: 'user', ...extra, message: { role: 'user', content: text } })

describe('extendSignals', () => {
  it('keeps the last `ticket claim` of the Bash tool, in both spellings', () => {
    let state = extendSignals(emptySignalState(), [bash('~/.claude/bin/ticket claim worfy-mvp 07')], { subagent: false })
    expect(state.signals.claim).toEqual({ epic: 'worfy-mvp', num: 7, command: '~/.claude/bin/ticket claim worfy-mvp 07' })
    state = extendSignals(state, [bash('cd /repo && ~/.claude/bin/ticket claim worfy-mvp/16; echo "КОД=$?"'), bash('git status')], { subagent: false })
    expect(state.signals.claim).toMatchObject({ epic: 'worfy-mvp', num: 16 })
    // Other subcommands, other tools and text are not claims.
    state = extendSignals(state, [bash('~/.claude/bin/ticket done worfy-mvp 12'), line({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'ticket claim worfy-mvp 30' }] } })], { subagent: false })
    expect(state.signals.claim).toMatchObject({ num: 16 })
  })

  describe('a `ticket claim` its own refusal takes back', () => {
    const result = (command: string, content: string, isError: boolean): string =>
      line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t-${command.length}`, content, is_error: isError }] } })
    const ran = (state: ReturnType<typeof emptySignalState>, command: string, content: string, isError = false) =>
      extendSignals(state, [bash(command), result(command, content, isError)], { subagent: false })
    const refusal = (path: string) => `${path}: already claimed 2026-11-10T09:00Z by branch fix/other; --branch worfy-mvp/07 is another branch. Resume your own claim with --branch fix/other, or take the ticket over with --force; nothing written`
    const bound = () => ran(emptySignalState(), 'ticket claim worfy-mvp 07 --branch worfy-mvp/07', '.scratch/worfy-mvp/issues/07-x.md:4\n  now: Status: claimed 2026-11-10T09:00Z')

    it('the refusal `ticket claim` prints takes the claim back to the one before it; a claim without its result yet counts', () => {
      let state = bound()
      expect(state.signals.claim).toMatchObject({ epic: 'worfy-mvp', num: 7 })
      state = extendSignals(state, [bash('~/.claude/bin/ticket claim worfy-mvp 12 --branch worfy-mvp/07')], { subagent: false })
      expect(state.signals.claim).toMatchObject({ num: 12 })
      state = extendSignals(state, [result('~/.claude/bin/ticket claim worfy-mvp 12 --branch worfy-mvp/07', `Exit code 1\n${refusal('.scratch/worfy-mvp/issues/12-x.md')}`, true)], { subagent: false })
      expect(state.signals.claim).toMatchObject({ num: 7 })
      // Behind `; echo "EXIT=$?"` the result is no error; the refusal line still takes it back.
      state = ran(state, 'ticket claim worfy-mvp 13; echo "EXIT=$?"', `${refusal('/w/.scratch/worfy-mvp/issues/13-y.md')}\nEXIT=1`)
      expect(state.signals.claim).toMatchObject({ num: 7 })
    })

    it('the refusal of a done Ticket takes the claim back too', () => {
      const done = (path: string, status: string) => `${path}: ${status} — the ticket is closed. File a new ticket for what is left, or open this one again with --force; nothing written`
      let state = ran(bound(), 'ticket claim worfy-mvp 12 --branch b', `Exit code 1\n${done('.scratch/worfy-mvp/issues/12-x.md', 'Status: done (2026-11-10)')}`, true)
      expect(state.signals.claim).toMatchObject({ num: 7 })
      state = ran(state, 'ticket claim worfy-mvp 13; echo "EXIT=$?"', `${done('.scratch/worfy-mvp/issues/13-y.md', 'Status: done')}\nEXIT=1`)
      expect(state.signals.claim).toMatchObject({ num: 7 })
      // Opened again on purpose: the line the claim prints about the old status is no refusal.
      state = ran(state, 'ticket claim worfy-mvp 14 --force', '.scratch/worfy-mvp/issues/14-z.md:3\n  was: Status: done (2026-11-10)\n  now: Status: claimed 2026-11-11T09:00Z')
      expect(state.signals.claim).toMatchObject({ num: 14 })
    })

    it('a claim that succeeded stays when a later command of the same call fails', () => {
      const state = ran(bound(), 'ticket claim worfy-mvp 14 --branch b; echo "EXIT=$?"; cat CLAUDE.md', 'x/worfy-mvp/issues/14-z.md:4\nEXIT=0\ncat: CLAUDE.md: No such file or directory', true)
      expect(state.signals.claim).toMatchObject({ num: 14 })
    })

    it('printing a file that quotes the refusal is no refusal', () => {
      const state = ran(bound(), 'ticket claim worfy-mvp 15 && cat harness/bin/ticket story.md', '`${rel(target)}: already claimed${since} by branch ${held}`\n- quoted: .scratch/worfy-mvp/issues/15-q.md: already claimed 2026-11-10T09:00Z by branch fix/other')
      expect(state.signals.claim).toMatchObject({ num: 15 })
    })

    it('two claims in one call: the refusal of the other ticket does not take back the last claim, the refusal of the last falls back to the first', () => {
      let state = ran(bound(), 'ticket claim worfy-mvp 20; ticket claim worfy-mvp 21', refusal('.scratch/worfy-mvp/issues/20-a.md'))
      expect(state.signals.claim).toMatchObject({ num: 21 })
      state = ran(bound(), 'ticket claim worfy-mvp 22; ticket claim worfy-mvp 23 ;', `.scratch/worfy-mvp/issues/22-b.md:4\n${refusal('.scratch/worfy-mvp/issues/23-c.md')}`)
      expect(state.signals.claim).toMatchObject({ num: 22 })
      // Both refused: the claim before the call.
      state = ran(bound(), 'ticket claim worfy-mvp 24; ticket claim worfy-mvp 25  ;', `${refusal('.scratch/worfy-mvp/issues/24-d.md')}\n${refusal('.scratch/worfy-mvp/issues/25-e.md')}`)
      expect(state.signals.claim).toMatchObject({ num: 7 })
    })
  })

  it('keeps the cwd and the branch of the last record that names them', () => {
    const state = extendSignals(
      emptySignalState(),
      [userText('hi', { cwd: '/repo', gitBranch: 'main' }), line({ type: 'system', subtype: 'x', cwd: '/repo/.claude/worktrees/07', gitBranch: 'worfy-mvp/07' }), line({ type: 'system', subtype: 'y' })],
      { subagent: false },
    )
    expect(state.signals).toMatchObject({ cwd: '/repo/.claude/worktrees/07', gitBranch: 'worfy-mvp/07' })
  })

  it('reads /ship-ticket and /epic-wave typed as commands and called through the Skill tool; the last one counts', () => {
    let state = extendSignals(emptySignalState(), [userText('<command-name>/epic-wave</command-name>\n<command-args>волна 9 эпика worfy-mvp</command-args>')], { subagent: false })
    expect(state.signals.skill).toEqual({ name: 'epic-wave', args: 'волна 9 эпика worfy-mvp' })
    state = extendSignals(state, [line({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 's', name: 'Skill', input: { skill: 'ship-ticket', args: 'worfy-mvp 16' } }] } })], { subagent: false })
    expect(state.signals.skill).toEqual({ name: 'ship-ticket', args: 'worfy-mvp 16' })
    state = extendSignals(state, [userText('<command-name>/qmd</command-name>\n<command-args>x</command-args>')], { subagent: false })
    expect(state.signals.skill?.name).toBe('ship-ticket')
  })

  it('reads the skills of the `worfy` plugin under their `worfy:` names, and no other plugin\'s skill of the same name', () => {
    const skillTool = (skill: string, args: string) => line({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 's', name: 'Skill', input: { skill, args } }] } })
    let state = extendSignals(emptySignalState(), [userText('<command-name>/worfy:epic-wave</command-name>\n<command-args>Ticket-ы 05, 06 эпика worfy-mvp</command-args>')], { subagent: false })
    expect(state.signals.skill).toEqual({ name: 'epic-wave', args: 'Ticket-ы 05, 06 эпика worfy-mvp' })
    state = extendSignals(state, [skillTool('worfy:ship-ticket', 'worfy-mvp 16')], { subagent: false })
    expect(state.signals.skill).toEqual({ name: 'ship-ticket', args: 'worfy-mvp 16' })
    state = extendSignals(state, [skillTool('worfy:epic-wave', 'worfy-mvp')], { subagent: false })
    expect(state.signals.skill).toEqual({ name: 'epic-wave', args: 'worfy-mvp' })
    // The bare names of the Harness before it became a plugin still count.
    state = extendSignals(state, [skillTool('/ship-ticket', 'worfy-mvp 7')], { subagent: false })
    expect(state.signals.skill).toEqual({ name: 'ship-ticket', args: 'worfy-mvp 7' })
    // Another plugin's skill of the same name is not the Harness: the last Harness call stays.
    state = extendSignals(state, [userText('<command-name>/other:epic-wave</command-name>\n<command-args>auberge</command-args>'), skillTool('other:ship-ticket', 'auberge 30')], { subagent: false })
    expect(state.signals.skill).toEqual({ name: 'ship-ticket', args: 'worfy-mvp 7' })
    const other = extendSignals(emptySignalState(), [userText('<command-name>/other:epic-wave</command-name>\n<command-args>auberge</command-args>'), skillTool('other:ship-ticket', 'auberge 30')], { subagent: false })
    expect(other.signals.skill).toBeNull()
  })

  it('binds a Session to its Epic through /worfy:epic-wave whatever the wording of the Autopilot command, and to its Ticket through /worfy:ship-ticket', () => {
    const bound = (command: string, args: string) => {
      const state = extendSignals(emptySignalState(), [userText(`<command-name>${command}</command-name>\n<command-args>${args}</command-args>`)], { subagent: false })
      return resolveBinding({ signals: state.signals }, workflow)
    }
    // The oldest wording, the one Autopilot sends today (ADR-0033) and the English one of the
    // Harness as a plugin (ticket worfy-harness/06): the Epic is a word of its own in each.
    for (const args of ['волна 3 эпика worfy-mvp', 'Ticket-ы 05, 06 эпика worfy-mvp', 'tickets 05, 06 of epic worfy-mvp']) {
      expect(bound('/worfy:epic-wave', args), args).toEqual({ target: { kind: 'epic', epic: 'worfy-mvp' }, source: 'skill', detail: `/epic-wave ${args}` })
      expect(bound('/epic-wave', args)?.target, args).toEqual({ kind: 'epic', epic: 'worfy-mvp' })
    }
    expect(bound('/worfy:ship-ticket', 'worfy-mvp 16')).toEqual({ target: { kind: 'ticket', epic: 'worfy-mvp', num: 16 }, source: 'skill', detail: '/ship-ticket worfy-mvp 16' })
    expect(bound('/other:ship-ticket', 'worfy-mvp 16')).toBeNull()
  })

  it('in a Session file, leaves out what a Subagent wrote there', () => {
    const state = extendSignals(emptySignalState(), [bash('ticket claim worfy-mvp 07', { isSidechain: true, cwd: '/repo/.claude/worktrees/07' })], { subagent: false })
    expect(state.signals).toEqual(EMPTY_AGENT_SIGNALS)
  })

  it('in a Subagent file, takes the Ticket path from the first prompt only', () => {
    const prompt = 'Тикет: /Users/someone/repo/.scratch/worfy-mvp/issues/12-рамка.md (один файл); соседи: .scratch/worfy-mvp/issues/16-привязка.md'
    let state = extendSignals(emptySignalState(), [userText(prompt, { isSidechain: true, cwd: '/repo' })], { subagent: true })
    expect(state.signals.task).toEqual({ epic: 'worfy-mvp', num: 12 })
    state = extendSignals(state, [userText('now .scratch/auberge/issues/30-x.md', { isSidechain: true })], { subagent: true })
    expect(state.signals.task).toEqual({ epic: 'worfy-mvp', num: 12 })
    const blocks = extendSignals(emptySignalState(), [line({ type: 'user', message: { content: [{ type: 'text', text: 'see .scratch/auberge/issues/30-x.md' }] } })], { subagent: true })
    expect(blocks.signals.task).toEqual({ epic: 'auberge', num: 30 })
  })

  it('in a Subagent file, takes a Ticket path written with `\\` (worfy-windows ticket 08)', () => {
    const prompt = 'Тикет: C:\\Users\\someone\\repo\\.scratch\\worfy-windows\\issues\\05-x.md'
    const state = extendSignals(emptySignalState(), [userText(prompt, { isSidechain: true, cwd: 'C:\\repo' })], { subagent: true })
    expect(state.signals.task).toEqual({ epic: 'worfy-windows', num: 5 })
  })

  it('reads a claim after a Windows path to the ticket script', () => {
    const state = extendSignals(emptySignalState(), [bash('C:\\Users\\someone\\bin\\ticket claim worfy-windows 05')], { subagent: false })
    expect(state.signals.claim).toMatchObject({ epic: 'worfy-windows', num: 5 })
  })

  it('in a Subagent file, drops cwd and gitBranch: they are the parent Session\'s, so the Ticket path in its task decides', () => {
    // Claude Code writes the Session's cwd and branch into every record of a Subagent's file.
    const inherited = { isSidechain: true, cwd: '/repo/.claude/worktrees/26', gitBranch: 'worfy-mvp/26' }
    const state = extendSignals(
      emptySignalState(),
      [userText('Ревью тикета .scratch/worfy-mvp/issues/16-привязка.md', inherited), line({ type: 'system', subtype: 'x', ...inherited })],
      { subagent: true },
    )
    expect(state.signals).toEqual({ ...EMPTY_AGENT_SIGNALS, task: { epic: 'worfy-mvp', num: 16 } })
    expect(resolveBinding({ signals: state.signals, subagent: true }, workflow)).toMatchObject({ target: { kind: 'ticket', epic: 'worfy-mvp', num: 16 }, source: 'task' })
    // A Subagent with no task and only the inherited branch is not bound.
    const scout = extendSignals(emptySignalState(), [userText('map the canvas code', inherited)], { subagent: true })
    expect(resolveBinding({ signals: scout.signals, subagent: true }, workflow)).toBeNull()
    // The Session's own file keeps them.
    expect(extendSignals(emptySignalState(), [userText('hi', { ...inherited, isSidechain: false })], { subagent: false }).signals).toMatchObject({ cwd: inherited.cwd, gitBranch: inherited.gitBranch })
  })

  it('keeps every branch a Session was on, the last one last, up to a limit; it binds by the last one alone', () => {
    const on = (gitBranch: string, more: Record<string, unknown> = {}): string => userText('go on', { gitBranch, ...more })
    let state = extendSignals(emptySignalState(), [on('main'), on('fix-price'), on('fix-price')], { subagent: false })
    state = extendSignals(state, [on('main'), on('of-a-subagent', { isSidechain: true })], { subagent: false })
    expect(state.branches).toEqual(['fix-price', 'main'])
    expect(state.signals.gitBranch).toBe('main')
    expect(extendSignals(emptySignalState(), [on('main')], { subagent: true }).branches).toEqual([])

    const many = extendSignals(state, Array.from({ length: BRANCHES_KEPT }, (_none, index) => on(`try-${index}`)), { subagent: false })
    expect(many.branches).toHaveLength(BRANCHES_KEPT)
    expect(many.branches).not.toContain('main')
    expect(many.branches.at(-1)).toBe(`try-${BRANCHES_KEPT - 1}`)
  })

  it('survives lines that are not JSON or not records', () => {
    const state = extendSignals(emptySignalState(), ['{not json', '42', 'null', bash('ticket claim worfy-mvp 07')], { subagent: false })
    expect(state.signals.claim?.num).toBe(7)
  })
})

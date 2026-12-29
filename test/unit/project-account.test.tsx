import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountsToChoose, type ProjectAccounts } from '../../src/renderer/projects/add-project'
import { AddProjectAccounts, ProjectAccountField } from '../../src/renderer/projects/ProjectAccount'
import { draftKey, useDraft, useQueueLost } from '../../src/renderer/session/drafts'
import { noAnswer } from '../../src/shared/ipc/linked'
import { isTicked } from './own-fields'

// The Vendor account of a Project in the interface (worfy-accounts ticket 05): the choice of "Add project" with two
// accounts of a Vendor or more, nothing chosen beforehand; the field of Project settings, whose change names the
// Project's running Sessions before it stops them, and offers to stop an Autopilot run first. With one account of a
// Vendor nothing new is shown (owner's decision 5). The messages in the queues of the stopped Sessions go back into the
// fields of their Nodes (worfy-polish ticket 581). main is replaced: each test sets its answers and reads its calls.

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const main = vi.hoisted(() => ({
  answers: {} as Record<string, Answer | Answer[]>,
  calls: [] as { machine: string | null | undefined; channel: string; input: unknown }[],
}))
const answer = (machine: string | null | undefined, channel: string, input: unknown): Promise<Answer> => {
  main.calls.push({ machine, channel, input })
  const set = main.answers[channel]
  const next = Array.isArray(set) ? (set.length > 1 ? set.shift() : set[0]) : set
  return Promise.resolve(next ?? { ok: false, error: `no answer for ${channel}` })
}
vi.mock('../../src/renderer/ipc', () => ({
  invoke: (channel: string, input?: unknown) => answer(undefined, channel, input),
  invokeOn: (machine: string | null, channel: string, input?: unknown) => answer(machine, channel, input),
  windowMachine: () => null,
  hasPreloadBridge: () => false,
  readableReason: (error: string) => error,
}))

const WORK = 'a1b2c3d4e5f60718'
const CLIENT = 'b2c3d4e5f6071829'
const TWO_CLAUDE = {
  vendors: [
    {
      vendor: 'claude',
      accounts: [
        { id: 'claude-first', label: 'Personal' },
        { id: WORK, label: 'Work' },
      ],
    },
    { vendor: 'codex', accounts: [{ id: 'codex-first', label: null }] },
  ],
} as const
const ONE_EACH = {
  vendors: [
    { vendor: 'claude', accounts: [{ id: 'claude-first', label: null }] },
    { vendor: 'codex', accounts: [{ id: 'codex-first', label: null }] },
  ],
} as const
const PROJECT = { id: 'alpha-0000000a', name: 'alpha' }
const TEMPLATES = { shipTicket: '', runWave: '', gateQueue: '', prReply: '', fixChecks: '', resolveConflicts: '', addressComments: '', ownerCheck: '' }

beforeEach(() => {
  main.calls.length = 0
  main.answers = { 'projects.accounts.choices': { ok: true, value: TWO_CLAUDE } }
})

afterEach(() => {
  cleanup()
})

const calls = (channel: string): unknown[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)

describe('which Vendors "Add project" asks about', () => {
  it('only a Vendor with two accounts or more; with one account each, none', () => {
    expect(accountsToChoose(TWO_CLAUDE).map((each) => each.vendor)).toEqual(['claude'])
    expect(accountsToChoose(ONE_EACH)).toEqual([])
    const both = { vendors: [TWO_CLAUDE.vendors[0], { vendor: 'codex', accounts: [{ id: 'codex-first', label: 'Home' }, { id: CLIENT, label: 'Client' }] }] } as const
    expect(accountsToChoose(both).map((each) => each.vendor)).toEqual(['claude', 'codex'])
  })
})

describe('the account step of "Add project"', () => {
  it('chooses nothing beforehand: Continue waits for a choice of every Vendor asked about', () => {
    const onChoose = vi.fn()
    const both = accountsToChoose({ vendors: [TWO_CLAUDE.vendors[0], { vendor: 'codex', accounts: [{ id: 'codex-first', label: 'Home' }, { id: CLIENT, label: 'Client' }] }] })
    render(<AddProjectAccounts vendors={both} onChoose={onChoose} onCancel={() => undefined} />)
    const dialog = screen.getByTestId('add-project-accounts')
    const claude = within(dialog).getByRole('radiogroup', { name: 'Claude account' })
    const codex = within(dialog).getByRole('radiogroup', { name: 'Codex account' })
    for (const radio of [...within(claude).getAllByRole('radio'), ...within(codex).getAllByRole('radio')]) expect(isTicked(radio)).toBe(false)
    const next = within(dialog).getByRole('button', { name: 'Continue' }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
    fireEvent.click(within(claude).getByRole('radio', { name: 'Work' }))
    expect(next.disabled).toBe(true)
    fireEvent.click(within(codex).getByRole('radio', { name: 'Home' }))
    expect(next.disabled).toBe(false)
    fireEvent.click(next)
    expect(onChoose).toHaveBeenCalledWith({ claude: WORK, codex: 'codex-first' })
  })

  it('Cancel chooses nothing', () => {
    const onChoose = vi.fn()
    const onCancel = vi.fn()
    render(<AddProjectAccounts vendors={accountsToChoose(TWO_CLAUDE)} onChoose={onChoose} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onChoose).not.toHaveBeenCalled()
  })
})

interface FieldOf {
  vendorAccounts?: Record<string, string>
  readOnly?: boolean
  machine?: string | null
}
/** The field with the accounts its window holds. */
function Held({ vendorAccounts, readOnly = false, ...rest }: FieldOf) {
  const [accounts, setAccounts] = useState<ProjectAccounts>({ used: vendorAccounts ?? {}, picked: {} })
  return <ProjectAccountField project={PROJECT} accounts={accounts} onAccounts={setAccounts} readOnly={readOnly} {...rest} />
}
async function field(props: FieldOf = {}) {
  render(<Held {...props} />)
  await act(async () => {})
}
const pick = (vendor: string, label: string): void => {
  fireEvent.click(screen.getByTestId(`project-account-${vendor}`))
  fireEvent.click(screen.getByRole('option', { name: label }))
}
const click = async (name: string): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}

describe('the Vendor account in Project settings', () => {
  it('is not shown with one account of each Vendor, nor when the choices cannot be read', async () => {
    main.answers['projects.accounts.choices'] = { ok: true, value: ONE_EACH }
    await field()
    expect(screen.queryByTestId('project-account-claude')).toBeNull()
    expect(screen.queryByText(/account/u)).toBeNull()
    cleanup()
    main.answers['projects.accounts.choices'] = { ok: false, error: 'no handler' }
    await field()
    expect(screen.queryByTestId('project-account-claude')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the account the Project uses: the first without the field', async () => {
    await field()
    expect(screen.getByTestId('project-account-claude').getAttribute('data-value')).toBe('claude-first')
    expect(screen.queryByTestId('project-account-codex')).toBeNull()
    cleanup()
    await field({ vendorAccounts: { claude: WORK } })
    expect(screen.getByTestId('project-account-claude').getAttribute('data-value')).toBe(WORK)
  })

  it('names the running Sessions before it stops them; Stop Sessions and change sends exactly those', async () => {
    main.answers['projects.accounts.set'] = [
      { ok: true, value: { status: 'confirm', sessions: [{ sessionId: 'orchestrator-a', name: 'Orchestrator' }, { sessionId: 'node-a', name: 'Claude Code Session 1f2e3d4c' }] } },
      { ok: true, value: { status: 'changed', settings: { actionTemplates: TEMPLATES, vendorAccounts: { claude: WORK } } } },
    ]
    await field()
    expect(screen.queryByRole('button', { name: 'Change account' })).toBeNull()
    pick('claude', 'Work')
    await click('Change account')
    expect(calls('projects.accounts.set')).toEqual([{ id: PROJECT.id, vendor: 'claude', accountId: WORK }])
    const confirm = screen.getByTestId('project-account-confirm')
    expect(confirm.textContent).toContain('Work')
    expect(within(confirm).getAllByTestId('project-account-session').map((row) => row.textContent)).toEqual(['Orchestrator', 'Claude Code Session 1f2e3d4c'])
    await click('Stop Sessions and change')
    expect(calls('projects.accounts.set')).toEqual([
      { id: PROJECT.id, vendor: 'claude', accountId: WORK },
      { id: PROJECT.id, vendor: 'claude', accountId: WORK, stop: ['orchestrator-a', 'node-a'], takeQueue: true },
    ])
    expect(screen.queryByTestId('project-account-confirm')).toBeNull()
    expect(screen.getByTestId('project-account-claude').getAttribute('data-value')).toBe(WORK)
    expect(screen.getByTestId('project-account-notice').textContent).toContain('Work')
  })

  describe('the messages in the queues of the stopped Sessions (worfy-polish 581)', () => {
    let fields = 0
    const CONFIRM = (orchestrator: string, node: string): Answer => ({
      ok: true,
      value: {
        status: 'confirm',
        sessions: [
          { sessionId: 'live-o', name: 'Orchestrator', node: { id: orchestrator, kind: 'orchestrator' }, waiting: 2 },
          { sessionId: 'live-n', name: 'Claude Code Session 1f2e3d4c', node: { id: node, kind: 'session' }, waiting: 1 },
          { sessionId: 'live-x', name: 'Session 5a6b7c8d' },
        ],
      },
    })
    const back = (orchestrator: string, node: string) => [
      { sessionId: 'live-o', node: { id: orchestrator, kind: 'orchestrator' }, messages: ['then the docs', 'then the tests'].map((text) => ({ text, attachments: [] })) },
      { sessionId: 'live-n', node: { id: node, kind: 'session' }, messages: [{ text: 'and the changelog', attachments: [] }] },
    ]
    const queued = (...texts: string[]): Answer => ({ ok: true, value: { queue: { items: texts.map((text, index) => ({ id: `q${index}`, text, attachments: 0, own: false, options: {} })), paused: false } } })

    /** Changes the account; `answerTo`: the answer to the confirmed change. Answers what the fields of both Nodes hold. */
    async function changed(answerTo: (orchestrator: string, node: string) => Answer, ...then: Answer[]) {
      const [orchestrator, node] = [`node-o${++fields}`, `node-n${fields}`]
      main.answers['projects.accounts.set'] = [CONFIRM(orchestrator, node), answerTo(orchestrator, node), ...then]
      const [chatKey, nodeKey] = [draftKey('chat', PROJECT.id, orchestrator), draftKey('node', PROJECT.id, node)]
      const { result } = renderHook(() => ({ chat: useDraft(chatKey)[0], node: useDraft(nodeKey)[0], lost: [useQueueLost(chatKey), useQueueLost(nodeKey)] }))
      await field({ machine: 'studio' })
      pick('claude', 'Work')
      await click('Change account')
      expect(screen.getAllByTestId('project-account-session').map((row) => row.textContent)).toEqual([
        'Orchestrator: 2 queued messages go back to its field',
        'Claude Code Session 1f2e3d4c: 1 queued message goes back to its field',
        'Session 5a6b7c8d',
      ])
      await click('Stop Sessions and change')
      expect(calls('projects.accounts.set').slice(1, 2)).toMatchObject([{ stop: ['live-o', 'live-n', 'live-x'], takeQueue: true }])
      return result.current
    }

    const IN_FIELDS = { chat: 'then the docs\n\nthen the tests', node: 'and the changelog', lost: [false, false] }

    const stopped = (orchestrator: string, node: string): Answer => ({ ok: true, value: { status: 'stopped', returned: back(orchestrator, node) } })

    it('go into the field of the Orchestrator and of the Session Node, and the account changes after them', async () => {
      expect(await changed(stopped, { ok: true, value: { status: 'changed', settings: { actionTemplates: TEMPLATES, vendorAccounts: { claude: WORK } } } })).toEqual(IN_FIELDS)
      expect(calls('projects.accounts.set')).toHaveLength(3)
      expect(calls('projects.accounts.set')[2]).toEqual({ id: PROJECT.id, vendor: 'claude', accountId: WORK })
      expect(screen.getByTestId('project-account-notice').textContent).toContain('Work')
    })

    it('are there while the Sessions still end, and stay when the account does not change', async () => {
      expect(await changed(stopped, new Promise<never>(() => undefined) as unknown as Answer)).toEqual(IN_FIELDS)
      cleanup()
      main.calls.length = 0
      expect(await changed(stopped, { ok: false, error: 'The disk is full' })).toEqual(IN_FIELDS)
      expect(screen.getByRole('alert').textContent).toContain('The disk is full')
      cleanup()
      main.calls.length = 0
      expect(await changed(stopped, { ok: true, value: { status: 'autopilot' } })).toEqual(IN_FIELDS)
      expect(screen.getByTestId('project-account-autopilot')).toBeTruthy()
    })

    it('after an answer the link lost, those the window saw come back; with an unknown queue the field says they may be lost', async () => {
      const lost: Answer = { ok: false, error: noAnswer('projects.accounts.set', 'Studio') }
      main.answers['agent.controls'] = [queued('then the docs', 'then the tests'), queued('and the changelog')]
      expect(await changed(() => lost)).toEqual(IN_FIELDS)
      cleanup()
      main.answers['agent.controls'] = { ok: false, error: 'no answer' }
      expect(await changed(() => lost)).toEqual({ chat: '', node: '', lost: [true, true] })
      expect(main.calls.filter((call) => call.channel === 'agent.controls').map((call) => call.machine)).toEqual(['studio', 'studio', 'studio', 'studio'])
    })

    it('stay in the queue when the change is refused: the fields do not get them', async () => {
      main.answers['agent.controls'] = [queued('then the docs', 'then the tests'), queued('and the changelog')]
      expect(await changed(() => ({ ok: false, error: 'This message is hidden from a Linked machine' }))).toEqual({ chat: '', node: '', lost: [false, false] })
    })
  })

  it('a change of one Vendor keeps the account picked for another (worfy-polish 448)', async () => {
    main.answers['projects.accounts.choices'] = { ok: true, value: { vendors: [TWO_CLAUDE.vendors[0], { vendor: 'codex', accounts: [{ id: 'codex-first', label: 'Home' }, { id: CLIENT, label: 'Client' }] }] } }
    main.answers['projects.accounts.set'] = { ok: true, value: { status: 'changed', settings: { actionTemplates: TEMPLATES, vendorAccounts: { claude: WORK } } } }
    await field()
    pick('codex', 'Client')
    pick('claude', 'Work')
    await act(async () => void fireEvent.click(screen.getAllByRole('button', { name: 'Change account' })[0]!))
    expect(calls('projects.accounts.set')).toEqual([{ id: PROJECT.id, vendor: 'claude', accountId: WORK }])
    expect(screen.getByTestId('project-account-codex').getAttribute('data-value')).toBe(CLIENT)
    expect(screen.getAllByRole('button', { name: 'Change account' })).toHaveLength(1)
  })

  it('Cancel of the confirmation stops nothing and keeps the account', async () => {
    main.answers['projects.accounts.set'] = { ok: true, value: { status: 'confirm', sessions: [{ sessionId: 'orchestrator-a', name: 'Orchestrator' }] } }
    await field()
    pick('claude', 'Work')
    await click('Change account')
    await click('Cancel')
    expect(calls('projects.accounts.set')).toHaveLength(1)
    expect(screen.queryByTestId('project-account-confirm')).toBeNull()
    expect(screen.getByTestId('project-account-claude').getAttribute('data-value')).toBe('claude-first')
  })

  it('with an Autopilot run going on offers to stop the run first', async () => {
    main.answers['projects.accounts.set'] = { ok: true, value: { status: 'autopilot' } }
    main.answers['autopilot.stop'] = { ok: true, value: { projectId: PROJECT.id, status: 'running' } }
    await field({ machine: 'studio' })
    pick('claude', 'Work')
    await click('Change account')
    expect(screen.getByTestId('project-account-autopilot').textContent).toContain('Autopilot run')
    await click('Stop run')
    expect(main.calls.find((call) => call.channel === 'autopilot.stop')).toEqual({ machine: 'studio', channel: 'autopilot.stop', input: { projectId: PROJECT.id } })
    expect(calls('projects.accounts.set')).toHaveLength(1)
  })

  it('read-only: the account shows, and cannot be changed', async () => {
    await field({ readOnly: true })
    expect((screen.getByTestId('project-account-claude') as HTMLButtonElement).disabled).toBe(true)
  })
})

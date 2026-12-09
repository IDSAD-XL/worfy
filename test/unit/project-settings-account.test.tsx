import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProjectSettings } from '../../src/renderer/shell/ProjectSettings'
import { flush } from './kit-window'

// The Vendor account field of "Project settings…" (worfy-accounts ticket 05) while the rest of the dialog still loads.
// The window that opens it re-renders on every change of the Projects (a running Orchestrator brings many), and the
// dialog's other sections answer one by one after the field is shown. The field asks main for the accounts once, and
// its open list stays open through both: a list made anew on each of them closes under the pointer (the e2e test of
// the change, test/e2e/project-accounts.spec.ts). main is replaced; the late answers are held until the list is open.

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const main = vi.hoisted(() => ({
  answers: {} as Record<string, Answer>,
  held: new Map<string, () => void>(),
  calls: [] as string[],
}))
const LATE = new Set(['terminal.shells', 'projects.reviewer.get', 'projects.masking.words.get'])
const answer = (channel: string): Promise<Answer> => {
  main.calls.push(channel)
  const value = main.answers[channel] ?? { ok: false, error: `no answer for ${channel}` }
  if (!LATE.has(channel)) return Promise.resolve(value)
  return new Promise((resolve) => main.held.set(channel, () => resolve(value)))
}
vi.mock('../../src/renderer/ipc', () => ({
  invoke: (channel: string) => answer(channel),
  invokeOn: (_machine: string | null, channel: string) => answer(channel),
  windowMachine: () => null,
  hasPreloadBridge: () => false,
  readableReason: (error: string) => error,
}))
vi.mock('../../src/renderer/projects/useProjects', () => ({ useReadOnly: () => null }))

const TEMPLATES = { shipTicket: '', runWave: '', gateQueue: '', prReply: '', fixChecks: '', resolveConflicts: '', addressComments: '', ownerCheck: '' }
const WORK = 'a1b2c3d4e5f60718'

beforeEach(() => {
  main.calls.length = 0
  main.held.clear()
  main.answers = {
    'projects.settings.get': { ok: true, value: { actionTemplates: TEMPLATES, vendorAccounts: { claude: WORK } } },
    'projects.accounts.choices': {
      ok: true,
      value: {
        vendors: [
          { vendor: 'claude', accounts: [{ id: 'claude-first', label: 'Personal' }, { id: WORK, label: 'Work' }] },
          { vendor: 'codex', accounts: [{ id: 'codex-first', label: null }] },
        ],
      },
    },
    'terminal.shells': { ok: true, value: [{ id: 'zsh', label: 'zsh', found: true }] },
    'projects.reviewer.get': { ok: true, value: { status: 'none' } },
    'projects.masking.words.get': { ok: true, value: { words: ['example'] } },
  }
})

afterEach(() => {
  cleanup()
})

/** The window of the sidebar: a new Project object and a new onClose on every change of the Projects. */
let renderAgain: () => void = () => undefined
function Window() {
  const [revision, setRevision] = useState(0)
  renderAgain = () => setRevision((count) => count + 1)
  return <ProjectSettings project={{ id: 'alpha-0000000a', name: 'alpha', revision } as { id: string; name: string }} machine={null} onClose={() => undefined} />
}

it('asks for the accounts once, and its open list stays open while the dialog loads and its window re-renders', async () => {
  render(<Window />)
  await flush()
  const field = screen.getByTestId('project-account-claude')
  expect(field.getAttribute('data-value')).toBe(WORK)
  fireEvent.click(field)
  const list = screen.getByRole('listbox', { name: 'Claude account' })
  const personal = screen.getByRole('option', { name: 'Personal' })

  // The rest of the dialog answers, and the window re-renders with every change of the Projects.
  for (const release of [...main.held.values()]) {
    release()
    await flush()
  }
  for (let count = 0; count < 5; count += 1) {
    act(() => renderAgain())
    await flush()
  }

  expect(main.calls.filter((channel) => channel === 'projects.accounts.choices')).toHaveLength(1)
  expect(screen.getByRole('listbox', { name: 'Claude account' })).toBe(list)
  expect(screen.getByRole('option', { name: 'Personal' })).toBe(personal)
  fireEvent.click(personal)
  expect(screen.getByTestId('project-account-claude').getAttribute('data-value')).toBe('claude-first')
})

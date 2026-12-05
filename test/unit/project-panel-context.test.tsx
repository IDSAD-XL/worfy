// The tab Context of the Project panel (worfy-project-panel ticket 06, spec «Context», stories 37 and 38): two blocks,
// Instructions — the files the agents of the Project read, each with where it comes from, its size and Open — and
// Claude memory, the component of Settings → Claude memory as it is. Both are this Machine's: a window on a Project of
// a Linked machine shows neither, and says why. The real renderer IPC client over a fake preload; what main lists is
// checked in project-instructions.test.ts.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { ClaudeMemoryRepoView } from '../../src/shared/ipc/claude-memory'
import type { InstructionFileView } from '../../src/shared/ipc/project-instructions'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'

const PROJECT = 'p-shop'

const files: InstructionFileView[] = [
  { id: 'repository:/repos/shop', kind: 'repository', name: 'CLAUDE.md', from: 'Repository shop', path: '/repos/shop/CLAUDE.md', size: 2048 },
  { id: 'personal', kind: 'personal', name: 'CLAUDE.md', from: 'Your Claude home', path: '/home/.claude/CLAUDE.md', size: 512 },
  { id: 'profile', kind: 'profile', name: 'rules.md', from: 'The Profile of the Project', path: '/home/.claude/worfy-harness/projects/shop/rules.md', size: 9000 },
]

const memory: ClaudeMemoryRepoView = {
  name: 'shop',
  root: '/repos/shop',
  dir: '/home/.claude/projects/-repos-shop/memory',
  source: 'default',
  readOnly: null,
  exists: true,
  index: { lines: 1, chars: 30, overLines: false, overChars: false, truncated: false },
  entries: [
    {
      file: 'deploy.md',
      name: 'deploy',
      description: 'Deploys go through the queue',
      type: 'project',
      originSessionId: null,
      modified: null,
      mtimeMs: Date.UTC(2026, 10, 30),
      size: 40,
      locked: null,
      inIndex: true,
      text: '---\nname: deploy\n---\nNever deploy on Friday.\n',
      truncated: false,
    },
  ],
}

const asked: { channel: string; input: unknown }[] = []
let answers: Record<string, (input: unknown) => unknown>

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  answers = {
    'appSettings.get': () => defaultAppSettings(),
    'projectInstructions.list': () => ({ files }),
    'projectInstructions.open': (input) => ({ path: files.find((each) => each.id === (input as { id: string }).id)!.path }),
    'claudeMemory.read': () => ({ repos: [memory] }),
  }
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      // An answer may be a promise: main still reading.
      return answer ? Promise.resolve(answer(input)).then((value) => ({ ok: true, value })) : Promise.resolve({ ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  window.history.replaceState({}, '', '/')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const sent = (channel: string): unknown[] => asked.filter((call) => call.channel === channel).map((call) => call.input)

async function mount() {
  const { ProjectPanel } = await import('../../src/renderer/project-panel/ProjectPanel')
  render(<ProjectPanel blocks={[]} workSections={[]} projectId={PROJECT} nodeId="orch" sessionId={null} />)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  fireEvent.click(screen.getByRole('tab', { name: 'Context' }))
  return screen.getByRole('tabpanel', { name: 'Context' })
}

describe('the tab Context of the Project panel', () => {
  it('stands between Work and Session', async () => {
    await mount()
    expect(screen.getAllByRole('tab').map((each) => each.textContent)).toEqual(['Work', 'Context', 'Session'])
  })

  it('shows Instructions — each file with where it comes from and its size — and the Claude memory of the Project', async () => {
    const tab = await mount()
    const instructions = within(tab).getByRole('region', { name: 'Instructions' })
    const rows = await within(instructions).findAllByTestId('project-instruction')
    expect(rows.map((row) => [within(row).getByTestId('project-instruction-name').textContent, within(row).getByTestId('project-instruction-from').textContent, within(row).getByTestId('project-instruction-size').textContent])).toEqual([
      ['CLAUDE.md', 'Repository shop', '2 KB'],
      ['CLAUDE.md', 'Your Claude home', '512 B'],
      ['rules.md', 'The Profile of the Project', '9 KB'],
    ])
    expect(sent('projectInstructions.list')).toEqual([{ projectId: PROJECT }])
    const claudeMemory = within(tab).getByRole('region', { name: 'Claude memory' })
    // The component of Settings, as it is: read for this Project, its entries shown.
    expect(await within(claudeMemory).findByTestId('claude-memory')).toBeTruthy()
    expect(await within(claudeMemory).findByText('deploy')).toBeTruthy()
    expect(sent('claudeMemory.read')).toEqual([{ projectId: PROJECT }])
  })

  it('Open opens that file: main is asked by the Project and the file’s id, never by a path', async () => {
    const tab = await mount()
    const rows = await within(tab).findAllByTestId('project-instruction')
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Open CLAUDE.md from Your Claude home' }))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(sent('projectInstructions.open')).toEqual([{ projectId: PROJECT, id: 'personal' }])
  })

  it('a file main cannot open: the reason stands by the list', async () => {
    delete answers['projectInstructions.open']
    const tab = await mount()
    const rows = await within(tab).findAllByTestId('project-instruction')
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Open CLAUDE.md from Repository shop' }))
    expect((await within(tab).findByRole('alert')).textContent).toBe('Not opened: no projectInstructions.open')
  })

  it('a list main could not read: the reason, and no rows', async () => {
    delete answers['projectInstructions.list']
    const tab = await mount()
    const instructions = within(tab).getByRole('region', { name: 'Instructions' })
    expect((await within(instructions).findByRole('alert')).textContent).toBe('Not read: no projectInstructions.list')
    expect(within(instructions).queryByTestId('project-instruction')).toBeNull()
  })

  it('another Project: the rows and the problem of the one before go at once, while the new list is read', async () => {
    const { ContextTab } = await import('../../src/renderer/project-panel/ContextTab')
    delete answers['projectInstructions.open']
    const { rerender } = render(<ContextTab projectId={PROJECT} />)
    const rows = await screen.findAllByTestId('project-instruction')
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Open CLAUDE.md from Repository shop' }))
    expect(await screen.findByText('Not opened: no projectInstructions.open')).toBeTruthy()
    // The list of the next Project is still being read.
    answers['projectInstructions.list'] = () => new Promise(() => undefined)
    rerender(<ContextTab projectId="p-other" />)
    expect(screen.queryByTestId('project-instruction')).toBeNull()
    expect(screen.queryByText('Not opened: no projectInstructions.open')).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Instructions' })).getByText('Reading…')).toBeTruthy()
    expect(sent('projectInstructions.list')).toEqual([{ projectId: PROJECT }, { projectId: 'p-other' }])
  })

  it('a Project with none of the files says so', async () => {
    answers['projectInstructions.list'] = () => ({ files: [] })
    const tab = await mount()
    const instructions = within(tab).getByRole('region', { name: 'Instructions' })
    expect(await within(instructions).findByText('None of these files is there: no CLAUDE.md, AGENTS.md, rules.md of the Profile or Harness rules.')).toBeTruthy()
  })
})

describe('the tab Context in a window on a Linked machine', () => {
  it('shows neither the Instructions nor the Claude memory, asks main for neither, and says why', async () => {
    window.history.replaceState({}, '', '/?machine=studio')
    const tab = await mount()
    expect(within(tab).queryByTestId('project-instruction')).toBeNull()
    expect(within(tab).queryByTestId('claude-memory')).toBeNull()
    expect(within(within(tab).getByRole('region', { name: 'Instructions' })).getByText('The Instructions are shown in worfy on the Machine of the Project: they are that machine’s files.')).toBeTruthy()
    expect(within(within(tab).getByRole('region', { name: 'Claude memory' })).getByText('Claude memory is shown in worfy on the Machine of the Project: it is that machine’s.')).toBeTruthy()
    expect(sent('projectInstructions.list')).toEqual([])
    expect(sent('claudeMemory.read')).toEqual([])
  })
})

// The transcript file of a Session on the fake agent of the poll specs (poll.spec.ts, linked-poll.spec.ts). Claude Code
// writes one beside its events and the fake agent does not, and a window that loads again reads what was said from there.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { projectDirName } from '../../src/main/claude-home/registry'
import { repoRoot } from './helpers'

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown }> }

/** The id of the Session of the Orchestrator of `projectId`, as its Node saved it. */
export async function orchestratorSessionId(window: Page, projectId: string): Promise<string> {
  const nodes = await window.evaluate(async (project) => {
    const result = await (globalThis as unknown as { worfy: Bridge }).worfy.invoke('layout.get', { projectId: project })
    return (result.value as { layout: { nodes: { kind: string; data: { sessionId?: string | null } }[] } }).layout.nodes
  }, projectId)
  const sessionId = nodes.find((node) => node.kind === 'orchestrator')?.data.sessionId
  expect(sessionId).toMatch(/^[0-9a-f-]{36}$/)
  return sessionId!
}

/** Writes the transcript of the first turns of poll.jsonl: each of `prompts` begins the next one. */
export function writePollTranscript({ claudeHome, cwd, sessionId, prompts }: { claudeHome: string; cwd: string; sessionId: string; prompts: readonly string[] }): void {
  const lines = readFileSync(join(repoRoot, 'test', 'fixtures', 'agent-scripts', 'poll.jsonl'), 'utf8').split('\n').filter((line) => line.trim() !== '')
  const records: { type?: string; message: unknown }[] = []
  let turn = -1
  for (const line of lines) {
    const { fake, type, message } = JSON.parse(line) as { fake?: string; type?: string; message?: unknown }
    if (fake === 'wait_message') {
      turn += 1
      if (turn === prompts.length) break
      records.push({ type: 'user', message: { role: 'user', content: prompts[turn] } })
    } else if (message !== undefined) records.push({ type, message })
  }
  const folder = join(claudeHome, 'projects', projectDirName(cwd))
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, `${sessionId}.jsonl`),
    records.map(({ type, message }, at) => `${JSON.stringify({ type, message, uuid: `${sessionId}-${at}`, isSidechain: false, timestamp: '2026-12-29T10:00:00.000Z', cwd, sessionId, entrypoint: 'sdk-ts', gitBranch: 'main' })}\n`).join(''),
  )
}

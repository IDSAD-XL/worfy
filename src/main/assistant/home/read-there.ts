// A reading tool of worfy-app in a Project of the other Machine of the pair (worfy-assistant-home ticket 06; ADR-0129):
// `assistantHome.read` there, for the Assistant that works here. That Machine masks the texts; here a Project gets the name
// it has on this Machine, and the source of each block of outside text says on which Machine it was read.
import { appReadAnswers, type AppReadAnswer, type AppReadName } from '../../../shared/assistant/app-reads'
import type { AppToolArgs } from '../../../shared/assistant/app-tools'
import { assistantHomeRead } from '../../../shared/ipc/assistant-home-acts'
import { shownReason, type IpcResult } from '../../../shared/ipc/channels'
import { LINK_LOST_ANSWER, NOT_KNOWN_THERE } from '../../../shared/ipc/linked'
import { notOpenRefusal } from '../../link/ipc-adapter'
import { outsideText, ToolError } from '../../mcp/app-reads'
import { idOn } from './ids'

export interface ReadThereDeps {
  partner: { id: string; name: string }
  /** Calls a channel there; never rejects (RemoteCalls.call). */
  call(machineId: string, channel: string, input: unknown): Promise<IpcResult<unknown>>
}

/** `value` with the source of every block of outside text in it on Machine `machine`. */
function sourced(value: unknown, machine: string): unknown {
  if (Array.isArray(value)) return value.map((each) => sourced(each, machine))
  if (value === null || typeof value !== 'object') return value
  const fields = value as Record<string, unknown>
  if (fields.kind === 'outside-text') return { ...fields, source: `${String(fields.source)} on ${machine}` }
  return Object.fromEntries(Object.entries(fields).map(([key, each]) => [key, sourced(each, machine)]))
}

/** Reads with `tool` there; `args` and the answer under this Machine's names. Rejects with a ToolError. */
export async function readThere<Name extends AppReadName>({ partner, call }: ReadThereDeps, tool: Name, args: AppToolArgs[Name]): Promise<AppReadAnswer<Name>> {
  const { id, name } = partner
  // A Session is asked for by its id alone.
  const { projectId: here } = args as { projectId?: string }
  const there = here?.slice(idOn(id, '').length)
  const result = await call(id, assistantHomeRead.name, { tool, args: there === undefined ? args : { ...args, projectId: there } })
  // What that Machine says of it is its text: data.
  const refused = (reason: string): ToolError => new ToolError(`${name} did not read it`, outsideText(here === undefined || there === undefined ? reason : reason.replaceAll(there, () => here), 'linked machine', name))
  if (!result.ok) {
    if (LINK_LOST_ANSWER.test(result.error)) throw new ToolError(`${shownReason(assistantHomeRead.name, result.error)}: try again in a moment`)
    if (result.error === notOpenRefusal(assistantHomeRead.name) || NOT_KNOWN_THERE.test(result.error)) throw new ToolError(`Update worfy on ${name}: it cannot read this for the Assistant yet`)
    throw refused(shownReason(assistantHomeRead.name, result.error))
  }
  const said = assistantHomeRead.output.safeParse(result.value)
  if (said.success && !said.data.ok) throw refused(said.data.reason)
  const answer = said.success && said.data.ok && said.data.tool === tool ? appReadAnswers[tool].safeParse(said.data.answer) : null
  if (answer?.success !== true) throw new ToolError(`${name} answered outside the contract`)
  return { ...(sourced(answer.data, name) as AppReadAnswer<Name>), ...(here !== undefined && 'projectId' in answer.data ? { projectId: here } : {}) }
}

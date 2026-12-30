// The `linked` domain (worfy-link ticket 09; ADR-0052, ADR-0053): how a window of this Machine
// works with the Projects of a Linked machine. Handled in src/main/ipc/linked.ts.
//
// The renderer never talks to a Linked machine itself. A call meant for Linked machine M goes to
// this Machine's main as `linked.invoke {machine, channel, input}`, and main passes it on over the
// link connection (src/main/link/remote-calls.ts); M's events come back as `linked.event`. Which
// channels go to M is decided by their access mark (src/shared/ipc/channels.ts): `project` and
// `desktop` channels; `local` and `link` ones stay on this Machine.
//
// Every channel here is `local`: they are this Machine's screen talking to its own main, and a
// Linked machine never calls them. The renderer learns a Linked machine's id, and the build and
// platform it announces (worfy-acceptance ticket 07); no token, certificate or address appears in
// this contract.
import { z } from 'zod'
import { OWNER_CHECK_PLATFORMS } from '../projects/action-templates'
import { eventChannel, invokeChannel, shownReason } from './channels'

/**
 * What a channel answered on the Linked machine, as `invoke` resolves on this one. `value` is typed
 * loosely here because one channel carries every channel's answers; main has parsed it with the
 * output schema of the channel called (src/main/link/remote-calls.ts) before it gets here, and the
 * payload of `linked.event` with the payload schema of its channel.
 */
export const linkedResultSchema = z.union([z.object({ ok: z.literal(true), value: z.unknown() }), z.object({ ok: z.literal(false), error: z.string() })])

/** What a call to a Linked machine answers while no connection to it is open, or when it closes during the call. */
export const unreachable = (channel: string, machineName: string): string => `${channel}: ${machineName} is unreachable`
/** What it answers when the Linked machine's answer does not come in time. */
export const noAnswer = (channel: string, machineName: string): string => `${channel}: ${machineName} did not answer in time`
/** The second of the two, as a call answers it. */
export const LINK_NO_ANSWER = /^[\w.]+: .+ did not answer in time$/
/** The first of the two, as a call answers it; the Machine's name is its first group. */
export const LINK_UNREACHABLE = /^[\w.]+: (.+) is unreachable$/
/** A Linked machine refused the input itself, before any handler ran: its worfy is older and does not know a field of it. */
export const NOT_KNOWN_THERE = /^[\w.]+: invalid input\n/
/** Either of the two: the link lost the answer, and what the call asked for may go on there. Not a handler's own failure. */
export const LINK_LOST_ANSWER = /^[\w.]+: .+ (did not answer in time|is unreachable)$/
/** What a call answers when the Linked machine's answer does not fit the channel as this Machine declares it: it was done there. */
export const outsideContract = (channel: string, machineName: string): string => `${channel}: ${machineName} answered outside the contract`
export const OUTSIDE_CONTRACT = /^[\w.]+: .+ answered outside the contract$/

/** What a field says of a message whose answer the link lost (worfy-polish ticket 319). */
export const MAY_HAVE_BEEN_SENT = 'May have been sent: check the transcript before sending again'
/** The same, over a field that holds another text by then. */
export const PREVIOUS_MAY_HAVE_BEEN_SENT = `Previous message: ${MAY_HAVE_BEEN_SENT}`
/** What the field of a Node says when the link lost the answer to a close, and the window did not know what waited in the queue (worfy-polish ticket 581). */
export const QUEUE_MAY_BE_LOST = 'Messages that waited in the queue may be lost: check the transcript'
/**
 * The message may have reached its Session, though the send failed with `error`: the link lost the answer to `agent.send`
 * itself. A step before it that lost its answer (a start of the Session, a check of an attachment) sent nothing.
 * shortcut: a call made while the Machine is known to be away reads so too, redo when main tells the two apart.
 */
export const mayHaveBeenSent = (error: string): boolean => error.startsWith('agent.send: ') && LINK_LOST_ANSWER.test(error)
/** What to say of a send that failed with `error`: `refused` (the error, unless given) of a message that was not sent. */
export const sendProblem = (error: string, refused: string = error): string => (mayHaveBeenSent(error) ? MAY_HAVE_BEEN_SENT : refused)

/**
 * What a card or a toast says of an answer to a request that failed with `error`, a call of `channel`: why, without the
 * channel's name. When the link lost what came of it, the answer may have been taken there (worfy-polish ticket 518).
 */
export const answerProblem = (channel: string, error: string): string => `${shownReason(channel, error)}${LINK_LOST_ANSWER.test(error) ? ': the answer may have gone through' : ''}`

const channelName = z.string().min(1).max(200)

/**
 * Calls `channel` on Linked machine `machine`. Only `project` and `desktop` channels go; anything
 * else, a Machine that is not linked or not reachable answers `{ok:false}` inside the value.
 */
export const linkedInvoke = invokeChannel('linked.invoke', z.object({ machine: z.uuid(), channel: channelName, input: z.unknown() }), linkedResultSchema, 'local')

/** An event of Linked machine `machine` on its channel `channel` (a `project` channel there). */
export const linkedEvent = eventChannel('linked.event', z.object({ machine: z.uuid(), channel: channelName, payload: z.unknown() }), 'local')

/** What this Machine knows of a Linked machine beyond the link state (src/shared/ipc/link.ts). */
export const linkedMachineSchema = z.object({
  id: z.uuid(),
  /** A connection to it is open. */
  online: z.boolean(),
  /** Whether it lets Linked machines work with its Projects; `unknown` until it said so. */
  sharing: z.enum(['yes', 'no', 'unknown']),
  /**
   * It shares them read-only with this Machine (worfy-link ticket 18): a call of a `write` channel
   * is refused there. Learned from its `projects-access` message, never from a refusal's text.
   */
  readOnly: z.boolean(),
  /**
   * Changes whenever what a window sees of the Machine starts afresh: another connection carries
   * the calls and what the old one subscribed to is gone, or sharing came back on. A window showing
   * this Machine loads again then.
   */
  epoch: z.number().int().nonnegative(),
  /**
   * Its build version, `<semver>+<SHA>[.dirty]`, as its `hello` over the connection the calls use says it
   * (worfy-acceptance ticket 07): the Acceptance view names the build of a Linked machine an item is checked on.
   * Absent while it is offline.
   */
  build: z.string().min(1).max(200).optional(),
  /** Its platform, from the same `hello`; absent while it is offline, and for a build before ticket 07. */
  platform: z.enum(OWNER_CHECK_PLATFORMS).optional(),
})
export type LinkedMachineInfo = z.output<typeof linkedMachineSchema>

export const linkedStateSchema = z.object({
  /** Grows with every change in main; a window keeps the state with the highest revision. */
  revision: z.number().int().nonnegative(),
  machines: z.array(linkedMachineSchema),
})
export type LinkedState = z.output<typeof linkedStateSchema>

export const linkedState = invokeChannel('linked.state', z.void(), linkedStateSchema, 'local')

/** Sent to this Machine's windows after any change of the state. */
export const linkedChanged = eventChannel('linked.changed', linkedStateSchema, 'local')

/**
 * The calling window shows Project `projectId` of Linked machine `machine` (null: none any more).
 * The Linked machine then keeps that Project's Orchestrator and documents open, as it does for its
 * own active Project, while some window shows it (`projects.hold` there).
 */
export const linkedOpen = invokeChannel(
  'linked.open',
  z.object({ machine: z.uuid(), projectId: z.string().min(1).nullable() }),
  z.object({ projectId: z.string().nullable() }),
  'local',
)

declare module './channels' {
  interface IpcContract {
    'linked.invoke': typeof linkedInvoke
    'linked.event': typeof linkedEvent
    'linked.state': typeof linkedState
    'linked.changed': typeof linkedChanged
    'linked.open': typeof linkedOpen
  }
}

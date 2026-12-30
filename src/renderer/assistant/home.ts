// The pair of Machines that shares one Assistant, as its section shows it (worfy-assistant-home ticket 03; ADR-0129): why a
// button does nothing now, the words about where the Assistant works, and whose an item is. The view says it in `home`;
// without a pair there is none, and nothing here changes the section.
import { createContext, useContext } from 'react'
import { foreignOf } from '../../shared/assistant/foreign'
import { movingNote } from '../../shared/assistant/pair'
import type { AssistantView, HomeTrouble, HomeView, WindowItem } from '../../shared/assistant/window'
import { windowMachine } from '../ipc'
import { readOnlyHint, writeAction, type WriteActionProps } from '../projects/read-only'
import { shortTime } from './format'
import { useAssistant } from './useAssistant'

/** `home` of the view the parts are drawn from. */
export const HomeContext = createContext<HomeView | undefined>(undefined)

/** Whether this window shows the Assistant: one of this Machine does, and one of the other Machine of the pair. */
export function showsAssistant(view: AssistantView | null): boolean {
  const machine = windowMachine()
  return machine === null || machine === view?.home?.machine.id
}

/** The name of the Machine where the Assistant works, when it is not this one. */
export const worksOn = (home: HomeView | undefined): string | null => (home === undefined || home.here ? null : home.machine.name)

/** Why every button that changes something does nothing; null: they work. */
export const heldHint = (home: HomeView | undefined): string | null => (home !== undefined && !home.here && home.access === 'read' ? readOnlyHint(home.machine.name) : null)

/** Why nothing can be written to the Assistant now: its Machine cannot be asked, it is off, or this Machine may only look; null: it can. */
export const sendHeld = (on: boolean, home: HomeView | undefined): string | null =>
  home?.trouble !== undefined ? `${home.machine.name} cannot be asked now` : on ? heldHint(home) : `Assistant is off on ${worksOn(home) ?? 'this machine'}`

type ButtonProps = WriteActionProps<unknown> & { 'data-busy'?: '' }

/**
 * The props of a button that changes `id`, an item or a card: as given, inactive with the reason while the home lets this
 * Machine only look, and inactive while a change of the same `id` has no answer yet.
 */
export function useActs(id: string): (onClick: () => void, title?: string) => ButtonProps {
  const hint = heldHint(useContext(HomeContext))
  const busy = useAssistant((state) => state.busy.includes(id))
  return (onClick, title) => (hint === null && busy ? { onClick: () => undefined, title, 'aria-disabled': 'true', 'data-busy': '' } : writeAction(hint, onClick, title))
}

/** The name of the Machine an item, a line of the journal or a Project is of, when it is of the other one. */
export function machineNameOf(id: string, home: HomeView | undefined): string | null {
  return home !== undefined && foreignOf(id)?.machine === home.machine.id ? home.machine.name : null
}

/** The Canvas a Session of the Project starts on: with a pair, by its Machine as this window sees it. */
export function canvasOf(projectId: string, home: HomeView | undefined): string {
  return home === undefined ? 'the Canvas' : `the Canvas of ${machineNameOf(projectId, home) ?? 'this machine'}`
}

/** What a card of the other Machine's item says of itself: as of when it is, and why its Snooze does not end. Null: nothing. */
export function itemNote(item: WindowItem, home: HomeView | undefined): string | null {
  if (home === undefined || machineNameOf(item.id, home) === null) return null
  const { name } = home.machine
  const parts: string[] = []
  // It answers, but could not read the items of this Project: what is known of them is from before that answer.
  const notRead = home.online && home.access !== 'off' && item.projectId !== null && home.notRead?.includes(item.projectId) === true
  if (item.unavailable === true && notRead) {
    parts.push(`${name} could not read the items of ${item.projectName ?? 'this Project'}.${home.knownAt === undefined ? '' : ` This is from before ${shortTime(home.knownAt)}.`}`)
  } else if (item.unavailable === true) {
    const why = !home.online ? `${name} is offline` : home.access === 'off' ? `${name} gives this Machine no access` : `${name} has not answered yet`
    parts.push(home.knownAt === undefined ? `${why}.` : `As of ${shortTime(home.knownAt)}: ${why}.`)
  }
  if (item.state === 'snoozed' && home.here) {
    if (home.access === 'read') parts.push(`Its Snooze does not end: ${readOnlyHint(name)}.`)
    else if (item.unavailable === true) parts.push(`Its Snooze ends once ${name} ${notRead ? 'can read them' : 'answers'}.`)
  }
  return parts.length === 0 ? null : parts.join(' ')
}

/** What the section says in place of the Assistant's screen: the line, and what to do about it. */
export function troubleText(trouble: HomeTrouble, { machine: { name }, online }: Pick<HomeView, 'machine' | 'online'>): { title: string; text: string } {
  switch (trouble.kind) {
    case 'offline':
      return { title: `Assistant is on ${name}, offline`, text: `${name} is gone for good? Remove it in Settings → Machines, then turn the Assistant on here` }
    case 'off':
      return { title: `Assistant is on ${name}`, text: 'Turn on access there: Settings → Machines' }
    case 'moving':
      return { title: `Moving to ${trouble.here === true ? 'this machine' : name}`, text: movingNote({ name, online, problem: trouble.reason ?? null }) }
    case 'reading':
      return { title: `Assistant is on ${name}`, text: 'Reading its screen…' }
    case 'update':
      return { title: `Update worfy on ${trouble.machines.join(' and ')}`, text: `Assistant is on ${name}, and the worfy of the two Machines do not understand each other` }
    case 'failed':
      return { title: `Assistant is on ${name}`, text: `Its screen did not come: ${trouble.reason}. worfy asks again by itself` }
  }
}

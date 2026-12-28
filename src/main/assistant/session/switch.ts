// The switch of the Assistant (worfy-assistant ticket 15; owner's decisions 7 and 10; ADR-0114): the setting «Assistant
// on this machine» of Settings → Assistant (`assistant.on` of the app settings, src/shared/assistant/settings.ts) starts
// the Assistant of ticket 10 (startAssistant) and stops it. Off while the person has not turned it on, for a new user
// and for one who updated worfy alike. After each start and each stop the section of the window is told
// (AssistantWindow.changed), so its «Assistant is off on this machine» and its box to write follow at once.
//
// The checks of sources follow the same setting in their scheduler (src/main/assistant/schedule/app.ts): off, the
// Assistant checks no source.
//
// After each start the introduction hears of it (worfy-assistant ticket 16, src/main/assistant/intro/): the first time the
// person turns the Assistant on, it introduces itself.
//
// `assistant.on` says that the Assistant works on this Machine. With one Assistant for two Machines (worfy-assistant-home
// ticket 01, src/main/assistant/home/) it also turns on when the Assistant moves here: that is not the person's turn, and
// the introduction is not owed.
import { assistantOn } from '../../../shared/assistant/settings'
import { appSettingsStore } from '../../settings/store'
import type { PowerEvents } from '../schedule/scheduler'
import { appAssistantHome } from '../home/app'
import { appAssistantIntro } from '../intro/app'
import { appAssistantWindow } from '../window/app'
import { startAssistant } from './app'

export interface AssistantSwitchDeps {
  /** Whether the Assistant is on and works on this Machine. */
  on(): boolean
  /** Whether the setting changes right now because the Assistant moves here from the other Machine, not by the person. */
  arriving?(): boolean
  /** Follows the changes of the setting; answers the function that stops it. */
  onChange(listener: () => void): () => void
  /** Starts the Assistant; answers its stop, or null when it did not start. */
  start(): (() => void) | null
  /** The section of the window: told after each start and stop. */
  changed(): void
  /** The person turned the setting on (it was off since worfy started), told before the start, which may not take. */
  turnedOn?(): void
  /** After each start that took but one of a move; `atStartup`: the setting has been on since worfy started, not turned on since. */
  started?(atStartup: boolean): void
  /** After the start that took of an Assistant that moved here. */
  arrived?(): void
  log?(message: string): void
}

/** Starts the Assistant when the setting is on and stops it when it is off; answers the function that stops both. */
export function followAssistantSwitch(deps: AssistantSwitchDeps): () => void {
  let stop: (() => void) | null = null
  const log = deps.log ?? ((message: string) => console.warn(`[assistant] ${message}`))
  // What turned it on last: worfy's own start, the person, or a move from the other Machine. A start that does not take
  // is tried again by the next change, for the same reason.
  let by: 'startup' | 'person' | 'move' = 'startup'
  let wasOn = true
  const follow = (): void => {
    const on = deps.on()
    if (on && !wasOn) by = deps.arriving?.() === true ? 'move' : 'person'
    wasOn = on
    if (on && stop === null) {
      if (by === 'person') deps.turnedOn?.()
      stop = deps.start()
      if (stop === null) return log('the Assistant did not start: the attention core is not running')
      deps.changed()
      if (by === 'move') deps.arrived?.()
      else deps.started?.(by === 'startup')
    } else if (!on && stop !== null) {
      const running = stop
      stop = null
      running()
      deps.changed()
    }
  }
  const unfollow = deps.onChange(follow)
  follow()
  return () => {
    unfollow()
    const running = stop
    stop = null
    running?.()
  }
}

/** The switch of the running app, over the app settings, after the attention core and the section have started. */
export function startAssistantSwitch(power: PowerEvents): () => void {
  const settings = appSettingsStore()
  return followAssistantSwitch({
    on: () => assistantOn(settings.get()),
    arriving: () => appAssistantHome().arriving(),
    onChange: (listener) => {
      settings.on('changed', listener)
      // Also of the pair: when a listener before this one throws, a change of the setting does not reach it, and the other
      // Machine is told that the Assistant has stopped here right after this.
      const offHome = appAssistantHome().onChange(listener)
      return () => {
        settings.off('changed', listener)
        offHome()
      }
    },
    start: () => startAssistant(power),
    changed: () => appAssistantWindow().changed(),
    turnedOn: () => {
      try {
        appAssistantIntro().owe()
      } catch (error) {
        console.warn('[assistant] the introduction could not be noted as owed', error)
      }
    },
    started: (atStartup) => {
      appAssistantIntro()
        .started(atStartup)
        .catch((error: unknown) => console.warn('[assistant] the introduction failed', error))
    },
    arrived: () => {
      try {
        appAssistantIntro().arrived()
      } catch (error) {
        console.warn('[assistant] the introduction could not be noted as not owed', error)
      }
    },
  })
}

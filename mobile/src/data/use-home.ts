// The Projects of this app for its screens: home.ts, autopilot.ts and earlier.ts over the links of the app.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import type { HomeProjectShown } from '../../../src/shared/home/read'
import type { ComputerView } from '../link/computers'
import { computers, transport, useComputer, wire } from '../link/use-computers'
import { createAutopilot, type Doing } from './autopilot'
import { createEarlier, type EarlierRead } from './earlier'
import { createFolders } from './folders'
import { type ComputerHome, createHome, type Homes, NO_HOME, projectOf } from './home'

export const home = createHome({ computers, transport, wire })
export const autopilot = createAutopilot({ transport, home })
export const folders = createFolders(transport)
const earlier = createEarlier(folders)
home.subscribe(() => earlier.keep(new Set(home.get().keys())))

export const useHomes = (): Homes => useSyncExternalStore(home.subscribe, home.get)

/** Where a page of a Project is: every page that is opened over it takes the same two. */
export interface Place {
  /** The id of the computer, and of the Project there. */
  computer: string
  project: string
}
/**
 * `view` and `project` are undefined once the phone has nothing of them any more; the page then goes back. By `home` a page
 * knows whether the list is an old one, and why (isOld and oldWords of projects.ts).
 */
export function useProject({ computer, project }: Place): { view: ComputerView | undefined; home: ComputerHome; project: HomeProjectShown | undefined } {
  const homes = useHomes()
  return { view: useComputer(computer), home: homes.get(computer) ?? NO_HOME, project: projectOf(homes, computer, project) }
}

export const useDoing = ({ computer, project }: Place): Doing => useSyncExternalStore(autopilot.subscribe, () => autopilot.get(computer, project))

/** The history of the Project, read when the page opens, with each new connection, when a chat opens or ends there, and by `again`. */
export function useEarlier(view: ComputerView | undefined, project: HomeProjectShown | undefined): EarlierRead & { again: () => void } {
  const [id, path] = [view?.id ?? '', project?.path ?? '']
  const [on, epoch] = [view?.state === 'on', view?.epoch]
  const open = project === undefined ? '' : [project.orchestrator, ...project.live].map((chat) => chat?.sdkSessionId ?? '').sort().join(' ')
  const [times, setTimes] = useState(0)
  useEffect(() => (on && path !== '' ? earlier.read(id, path) : undefined), [on, epoch, id, path, open, times])
  const read = useSyncExternalStore(earlier.subscribe, useCallback(() => earlier.get(id, path), [id, path]))
  return { ...read, again: useCallback(() => setTimes((before) => before + 1), []) }
}

/** Reads the last lists and follows the computers. Called once, by App. */
export function useHomeLife(): void {
  useEffect(() => {
    const stop = home.start()
    const listener = AppState.addEventListener('change', (now) => {
      if (now === 'background') void home.save()
    })
    return () => {
      listener.remove()
      stop()
    }
  }, [])
}

const MINUTE = 60_000

/** The time, for the ages on a page: every minute anew, and when the app comes to the front. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE)
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(Date.now())
    })
    return () => {
      clearInterval(timer)
      listener.remove()
    }
  }, [])
  return now
}

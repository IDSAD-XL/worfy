// The links of this app for its screens: the Swift module, or made-up computers when a UI test asked for them.
import { useEffect, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { nativeLink } from '../../modules/worfy-link'
import { version } from '../../package.json'
import { createDemo } from '../demo/computer'
import { type ComputerView, createComputers, type Links } from './computers'
import { createTransport } from './transport'

/** The device: also where data/use-home.ts keeps its file. */
export const wire = nativeLink.demo === '' ? nativeLink : createDemo(nativeLink.demo, (password, salt, bytes) => nativeLink.scrypt(password, salt, bytes), (on) => nativeLink.awake(on))
export const computers = createComputers(wire, { build: version })
export const transport = createTransport(computers)

export const useLinks = (): Links => useSyncExternalStore(computers.subscribe, computers.get)

/** undefined: the phone is not linked with it any more. */
export const useComputer = (id: string): ComputerView | undefined => useLinks().computers.find((computer) => computer.id === id)

/** Reads the links and keeps the connections while the app is in front. Called once, by App. */
export function useLinkLife(): void {
  useEffect(() => {
    computers.front(AppState.currentState !== 'background')
    void computers.start()
    // `inactive` is a moment: a call, or the list of apps.
    const listener = AppState.addEventListener('change', (now) => {
      if (now !== 'inactive') computers.front(now === 'active')
    })
    return () => listener.remove()
  }, [])
}

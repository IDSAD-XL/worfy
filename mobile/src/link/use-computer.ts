// The Link of this app: the Swift module, or the made-up computer when a UI test asked for it.
import { useEffect, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { nativeLink } from '../../modules/worfy-link'
import { createDemo } from '../demo/computer'
import { createComputer, type ComputerView } from './computer'
import { createTransport } from './transport'

export const transport = createTransport(nativeLink.demo ? createDemo() : nativeLink)
export const computer = createComputer(transport)

export const useComputer = (): ComputerView => useSyncExternalStore(computer.subscribe, computer.get)

/**
 * Reads the linked computer and connects to it, when the app opens and each time it comes to the front. A connection that ends
 * while the app is in front waits for "Try again". Called once, by App.
 */
export function useConnection(): void {
  useEffect(() => {
    void computer.start()
    // iOS lets go of the connection of an app that is not in front.
    const listener = AppState.addEventListener('change', (now) => {
      if (now === 'active') void computer.connect()
    })
    return () => listener.remove()
  }, [])
}

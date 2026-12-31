// The pushes of this app for its screens: push.ts over the Swift module, or over a made-up phone in a UI test.
import { type NavigationContainerRefWithCurrent, StackActions } from '@react-navigation/native'
import { useCallback, useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { linkPing } from '../../../src/shared/ipc/link'
import { nativeLink, nativePush } from '../../modules/worfy-link'
import type { Pages } from '../App'
import { home } from '../data/use-home'
import { createDemoPush } from '../demo/push'
import { isTyped } from '../kit/typed'
import { transport } from '../link/use-computers'
import { createPresses, type Permission, type PushWire } from './push'

const push: PushWire = nativeLink.demo === '' ? nativePush : createDemoPush(nativeLink.demo)
const startPresses = createPresses({ push, home, alive: (computer) => transport.call(computer, linkPing, undefined), busy: isTyped })

/** null until iOS has said it. Read again when the app comes back: the person may have been in the settings of iOS. */
export function usePermission(): { permission: Permission | null; ask: () => Promise<void> } {
  const [permission, setPermission] = useState<Permission | null>(null)
  useEffect(() => {
    let left = false
    const read = (): void =>
      void push.permission().then(
        (now) => left || setPermission(now),
        () => undefined,
      )
    read()
    const listener = AppState.addEventListener('change', (now) => {
      if (now === 'active') read()
    })
    return () => {
      left = true
      listener.remove()
    }
  }, [])
  return { permission, ask: useCallback(async () => setPermission(await push.ask()), []) }
}

/** A pressed push opens its page. Called once, by App; `ready` once `pages` can be told where to go. */
export function usePresses(pages: NavigationContainerRefWithCurrent<Pages>, ready: boolean): void {
  useEffect(() => {
    if (!ready) return
    return startPresses((page) => {
      // The first page is Home whatever is open, and it stays as it is: what was searched there too.
      if (page === null) {
        if (pages.canGoBack()) pages.dispatch(StackActions.popToTop())
        return
      }
      // The person may have gone on meanwhile: nobody is taken away from a page.
      if (pages.getCurrentRoute()?.name === 'Home') pages.navigate('Need', page)
    })
  }, [pages, ready])
}

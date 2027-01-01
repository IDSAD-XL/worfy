// The pushes of this app for its screens: push.ts over the Swift module, or over a made-up phone in a UI test.
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native'
import { useCallback, useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { linkPing } from '../../../src/shared/ipc/link'
import { nativeLink, nativePush } from '../../modules/worfy-link'
import type { Pages } from '../App'
import { home } from '../data/use-home'
import { createDemoPush } from '../demo/push'
import { isTyped } from '../kit/typed'
import { transport } from '../link/use-computers'
import { createPresses, mayOpen, type Permission, type PushWire, toOverview } from './push'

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
      if (page === null) for (const step of toOverview(pages.getRootState())) pages.dispatch(step)
      // The person may have gone on meanwhile.
      else if (mayOpen(pages.getCurrentRoute()?.name)) pages.navigate('Need', page)
    })
  }, [pages, ready])
}

// Handlers of the `checkCopy` domain (src/shared/ipc/check-copy.ts, worfy-guided-acceptance ticket 06): the second worfy that shows a
// check of a screen. In the worfy of the person they open and close it (appCheckCopy, ./acceptance.ts).
import { checkCopyClose, checkCopyGet, checkCopyOpen } from '../../shared/ipc/check-copy'
import type { CheckCopyDriver } from '../acceptance/check-copy-driver'
import { appCheckCopy } from './acceptance'
import { defineHandler, type HandlerModule } from './index'

/** The handlers over a driver; tests pass their own. */
export function checkCopyHandlers(driver: () => Pick<CheckCopyDriver, 'state' | 'show' | 'close'>): HandlerModule {
  return [
    defineHandler(checkCopyGet, () => driver().state()),
    defineHandler(checkCopyOpen, ({ check }) => driver().show(check)),
    defineHandler(checkCopyClose, () => driver().close()),
  ]
}

export default checkCopyHandlers(appCheckCopy) satisfies HandlerModule

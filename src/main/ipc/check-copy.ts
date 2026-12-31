// Handlers of the `checkCopy` domain (src/shared/ipc/check-copy.ts, worfy-guided-acceptance ticket 06): the second worfy that shows a
// check of a screen. In the worfy of the person they open and close it (appCheckCopy, ./acceptance.ts); in the copy itself
// they say what to show, and take the answer (check-copy-side.ts).
import { checkCopyAsk, checkCopyClose, checkCopyGet, checkCopyLook, checkCopyOpen, checkCopySay } from '../../shared/ipc/check-copy'
import type { CheckCopyDriver } from '../acceptance/check-copy-driver'
import { appCheckCopySide, takePicture, type CheckCopySide } from '../acceptance/check-copy-side'
import { appCheckCopy } from './acceptance'
import { defineHandler, type HandlerModule } from './index'

/** The handlers over a driver and the side of a copy; tests pass their own. */
export function checkCopyHandlers(driver: () => Pick<CheckCopyDriver, 'state' | 'show' | 'close'>, side: () => CheckCopySide | undefined): HandlerModule {
  const inCopy = (): CheckCopySide => {
    const copy = side()
    if (copy === undefined) throw new Error('This is no check copy')
    return copy
  }
  return [
    defineHandler(checkCopyGet, () => driver().state()),
    defineHandler(checkCopyOpen, ({ check }) => driver().show(check)),
    defineHandler(checkCopyClose, () => driver().close()),
    defineHandler(checkCopyAsk, () => side()?.ask() ?? null),
    defineHandler(checkCopyLook, (_input, { event }) => takePicture(inCopy(), () => event.sender.capturePage())),
    defineHandler(checkCopySay, ({ n, answer }) => inCopy().say(n, answer)),
  ]
}

export default checkCopyHandlers(appCheckCopy, appCheckCopySide) satisfies HandlerModule

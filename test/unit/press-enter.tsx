// Enter as a browser gives it to the control with the focus: a keydown, and the click a button makes of it unless somebody
// took the key; held, the keydown repeats, each time on whatever has the focus by then (worfy-polish ticket 530).
import { fireEvent } from '@testing-library/react'

/** Presses Enter once and holds it for `repeats` more keydowns. */
export function pressEnter(repeats = 0): void {
  for (let press = 0; press <= repeats; press++) {
    const at = document.activeElement ?? document.body
    if (fireEvent.keyDown(at, { key: 'Enter', repeat: press > 0 }) && at instanceof HTMLButtonElement) fireEvent.click(at)
  }
  fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Enter' })
}

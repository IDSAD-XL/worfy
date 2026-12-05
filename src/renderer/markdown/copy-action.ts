// A Copy icon's press: the text goes to the clipboard, the icon is a check and a screen reader hears «Copied» for a while.
// Shared by the icons under a message (session/Transcript.tsx, worfy-polish ticket 206) and the button of a code block
// (CodeBlock.tsx, ticket 207); the icons themselves are there, their rules in markdown.css (.w-icon-action).

/** The attributes of an icon of 14 px beside Copy. */
export const ICON = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const

/** How long Copy shows its check, ms. */
const COPIED_MS = 1500

export interface CopyAction {
  /** Copies `text` and marks `button`; a refused clipboard only goes to the console. */
  copy: (text: string, button: Element) => void
  /** Takes the check and «Copied» away. */
  end: () => void
}

/**
 * The Copy of one place on the screen, one check at a time. It shows through the document itself: React would draw the
 * whole text again for it, twice a copy. `region` is the live region that says «Copied», outside the text so that find
 * and the comments on quotes never read it; with none there any more, nothing is shown. `where` names a failure.
 */
export function copyAction(region: { readonly current: HTMLElement | null }, where: string): CopyAction {
  let copied: { button: Element; timer: ReturnType<typeof setTimeout> } | null = null
  const end = (): void => {
    if (copied === null) return
    clearTimeout(copied.timer)
    copied.button.removeAttribute('data-copied')
    copied = null
    if (region.current !== null) region.current.textContent = ''
  }
  const copy = (text: string, button: Element): void => {
    void globalThis.navigator?.clipboard
      ?.writeText(text)
      .then(() => {
        if (region.current === null) return
        end()
        button.setAttribute('data-copied', '')
        region.current.textContent = 'Copied'
        copied = { button, timer: setTimeout(end, COPIED_MS) }
      })
      .catch((error: unknown) => console.error(`[${where}] copy failed`, error))
  }
  return { copy, end }
}

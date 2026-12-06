// What axe's rule label-content-name-mismatch compares, close enough for a component test: the text a control shows
// (what a screen reader is not told to skip, aria-hidden subtrees left out) must be part of its aria-label, both with
// case, punctuation and runs of white space set aside. Each element's text counts as its own word, as the tiles lay
// their parts out as blocks.

/** A range of code points for a character class, built at run time: its ends are white space and rare marks. */
const range = (from: number, to: number): string => `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`

/** axe's punctuation (its getPunctuationRegExp), which both sides lose before they are compared. */
const PUNCTUATION = new RegExp(`[${range(0x2000, 0x206f)}${range(0x2e00, 0x2e7f)}${String.raw`\\'!"#$%&£¢¥§€()*+,\-./:;<=>?@[\]^_`}${'`'}{|}~±]`, 'gu')

const sanitize = (text: string): string => text.replace(PUNCTUATION, ' ').replace(/\s+/gu, ' ').trim().toLowerCase()

/** The text `element` shows to everyone, aria-hidden parts left out. */
export function visibleText(element: Element): string {
  const parts: string[] = []
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? '')
      return
    }
    if (node instanceof Element && (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('hidden'))) return
    for (const child of node.childNodes) walk(child)
    parts.push(' ')
  }
  for (const child of element.childNodes) walk(child)
  return sanitize(parts.join(''))
}

/** The name `element` is given: the text of the elements its aria-labelledby names (hidden ones too), else its aria-label. */
function givenName(element: Element): string {
  const ids = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/u).filter((id) => id !== '')
  if (ids.length === 0) return element.getAttribute('aria-label') ?? ''
  return ids.map((id) => element.ownerDocument.getElementById(id)?.textContent ?? '').join(' ')
}

/** Whether the name of `element` holds the text it shows (the rule's verdict, without axe). */
export function nameHoldsVisibleText(element: Element): { name: string; visible: string; holds: boolean } {
  const name = sanitize(givenName(element))
  const visible = visibleText(element)
  return { name, visible, holds: visible === '' || name.includes(visible) }
}

import { useEffect, type MouseEvent, type ReactNode } from 'react'
import { copyAction, ICON } from './copy-action'
import { textOf } from './github'

// A code block of the one markdown renderer (Markdown.tsx) with its Copy button (worfy-polish ticket 207): in every chat,
// and in the documents that go through the same renderer. The buttons stand beside the <pre>, over its top right corner,
// so they stay while a long line scrolls under them; their hover is markdown.css alone (.w-md__code). One constant
// element and one handler serve every block: a streaming answer draws the text again on each delta and skips them.
//
// Nothing of it is text of the page: find (session/transcript-find.ts) and the comments on quotes (session/QuoteComments.tsx)
// count the characters of the message. «Copied» is said from the body, in one live region for all blocks.

const region: { current: HTMLElement | null } = { current: null }

/** Puts the live region into the page: a screen reader hears only one that was there before its text. */
function connectRegion(): void {
  if (region.current === null) {
    region.current = document.createElement('div')
    region.current.className = 'w-md__copied'
    region.current.setAttribute('aria-live', 'polite')
    region.current.dataset['testid'] = 'code-copied'
  }
  if (!region.current.isConnected) document.body.append(region.current)
}

const { copy } = copyAction(region, 'code block')

/** The text of the block as the page has it at the press, without the line break that ends its last line. */
function onCopy(event: MouseEvent<HTMLButtonElement>): void {
  const button = event.currentTarget
  const code = button.closest('.w-md__code')?.querySelector('pre')?.textContent ?? ''
  copy(code.replace(/\n$/, ''), button)
}

/** The two icons of a Copy button: its own, and the check it is while `data-copied` stands on the button. */
export function CopyIcons() {
  return (
    <>
      <svg {...ICON} className="w-icon-action__idle">
        <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
        <path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
      </svg>
      <svg {...ICON} className="w-icon-action__done" strokeWidth={2}>
        <path d="M3.5 8.5l3 3 6-7" />
      </svg>
    </>
  )
}

const COPY_CODE = (
  <button type="button" className="w-icon-action" data-testid="code-copy" aria-label="Copy code" title="Copy code" onClick={onCopy}>
    <CopyIcons />
  </button>
)

/** The `pre` of a markdown code block; an empty one has nothing to copy. */
export function CodeBlock({ node, children }: { node?: Parameters<typeof textOf>[0]; children?: ReactNode }) {
  useEffect(() => {
    connectRegion()
  }, [])
  return (
    <div className="w-md__code">
      <pre>{children}</pre>
      {textOf(node) === '' ? null : <div className="w-md__code-actions">{COPY_CODE}</div>}
    </div>
  )
}

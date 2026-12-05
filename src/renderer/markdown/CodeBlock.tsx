import { useContext, useEffect, useMemo, type MouseEvent, type ReactNode } from 'react'
import { snippetCommand } from '../../shared/terminal/snippet'
import { currentPlatform } from '../platform'
import { copyAction, ICON } from './copy-action'
import { textOf } from './github'
import { SnippetMessageContext, SnippetRunContext, type Snippet } from './snippet-run'

// A code block of the one markdown renderer (Markdown.tsx) with its Copy button (worfy-polish ticket 207): in every chat,
// and in the documents that go through the same renderer. The buttons stand beside the <pre>, over its top right corner,
// so they stay while a long line scrolls under them; their hover is markdown.css alone (.w-md__code). One constant
// element and one handler serve every block: a streaming answer draws the text again on each delta and skips them.
//
// Nothing of it is text of the page: find (session/transcript-find.ts) and the comments on quotes (session/QuoteComments.tsx)
// count the characters of the message. «Copied» is said from the body, in one live region for all blocks.
//
// In a Session's chat a block that is a command also has Run, and under it the terminal Run opened (worfy-polish ticket
// 208): the chat gives both (snippet-run.ts).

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

/** The syntax node of a block: what react-markdown gives, its place in the message among it. */
type BlockNode = NonNullable<Parameters<typeof textOf>[0]> & { position?: { start: { offset?: number | undefined } } | undefined }

/** The word after the fence, from the class of the block's `code`; null without one. */
function languageOf(node: BlockNode | undefined): string | null {
  const code = node?.children?.[0] as { properties?: { className?: unknown } } | undefined
  const classes = code?.properties?.className
  const named = Array.isArray(classes) ? classes.find((each) => typeof each === 'string' && each.startsWith('language-')) : undefined
  return typeof named === 'string' ? named.slice('language-'.length) : null
}

/** What Run of this block runs; null for a block without one. */
function useSnippet(node: BlockNode | undefined, text: string, off: boolean): Snippet | null {
  const message = useContext(SnippetMessageContext)
  const language = languageOf(node)
  const offset = node?.position?.start.offset
  return useMemo(() => {
    if (off || message === null || offset === undefined) return null
    const command = snippetCommand(language, text, currentPlatform() === 'windows')
    return command === null ? null : { id: `${message}@${offset}`, command }
  }, [off, message, offset, language, text])
}

/** The `pre` of a markdown code block; an empty one has nothing to copy. */
export function CodeBlock({ node, children }: { node?: BlockNode; children?: ReactNode }) {
  useEffect(() => {
    connectRegion()
  }, [])
  const text = textOf(node)
  const run = useContext(SnippetRunContext)
  const snippet = useSnippet(node, text, run === null)
  const block = (
    <div className={snippet === null ? 'w-md__code' : 'w-md__code w-md__code--run'}>
      <pre>{children}</pre>
      {text === '' ? null : (
        <div className="w-md__code-actions">
          {run === null || snippet === null ? null : run.button(snippet)}
          {COPY_CODE}
        </div>
      )}
    </div>
  )
  return (
    <>
      {block}
      {run === null || snippet === null ? null : run.terminal(snippet)}
    </>
  )
}

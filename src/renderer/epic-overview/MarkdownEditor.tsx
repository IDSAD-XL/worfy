// The markdown editor of the Epic overview (worfy-epic-overview ticket 12): CodeMirror 6 in the light build ticket 01
// chose — state, view, commands, language, and the bare @lezer/markdown parser with GFM instead of
// @codemirror/lang-markdown, which would bring the HTML, CSS and JavaScript languages along. SectionEditor.tsx loads
// this module with import() on the first «Edit», so the editor is a chunk of its own and the window does not load it
// before.
//
// The colours are worfy's variables (theme/tokens.css), which follow prefers-color-scheme: one theme serves light and
// dark. The text is LF inside the editor; the edit channel gives the new lines the file's own ending (CRLF, CR) when it
// writes (src/shared/workflow/section-edit.ts). Tab is not taken (no indentWithTab): the focus moves on. Esc is taken —
// it calls `onEscape` and leaves the text as it is — so the overview does not close under the person's typing.
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { defineLanguageFacet, HighlightStyle, Language, LanguageSupport, syntaxHighlighting } from '@codemirror/language'
import { EditorState, Prec } from '@codemirror/state'
import { drawSelection, EditorView, keymap } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { GFM, parser } from '@lezer/markdown'
import { useEffect, useRef } from 'react'

const markdown = new LanguageSupport(new Language(defineLanguageFacet(), parser.configure(GFM), [], 'markdown'))

const highlight = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '600', color: 'var(--text)' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--accent)' },
  { tag: tags.monospace, color: 'var(--text-secondary)' },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.quote, tags.meta], color: 'var(--text-muted)' },
])

const theme = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'var(--surface)', border: '1px solid var(--border-strong)', borderRadius: '6px' },
  '&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '1px' },
  '.cm-content': { fontFamily: 'var(--font-mono)', fontSize: '12.5px', lineHeight: '1.55', padding: '10px 0', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 12px' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)' },
})

export interface MarkdownEditorProps {
  /** The markdown the editor opens with. */
  initial: string
  /** What a screen reader hears for the text field. */
  label: string
  /** Each change of the text. */
  onText: (text: string) => void
  /** Esc in the editor: the text stays. */
  onEscape: () => void
}

/**
 * The editor of one section: created once per opening, with the focus in it. `initial` is read when it is created only:
 * the text typed since lives in the editor (and, through `onText`, in the draft of edits-store.ts).
 */
export default function MarkdownEditor({ initial, label, onText, onEscape }: MarkdownEditorProps) {
  const holder = useRef<HTMLDivElement>(null)
  const start = useRef(initial)
  const latest = useRef({ onText, onEscape })
  useEffect(() => {
    latest.current = { onText, onEscape }
  })
  useEffect(() => {
    const parent = holder.current
    if (parent === null) return
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: start.current,
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          markdown,
          syntaxHighlighting(highlight),
          theme,
          Prec.highest(
            keymap.of([
              {
                key: 'Escape',
                run: () => {
                  latest.current.onEscape()
                  return true
                },
              },
            ]),
          ),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.contentAttributes.of({ 'aria-label': label }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) latest.current.onText(update.state.doc.toString())
          }),
        ],
      }),
    })
    view.focus()
    return () => view.destroy()
  }, [label])
  return <div ref={holder} className="w-eo-ed__editor" data-testid="epic-section-editor" />
}

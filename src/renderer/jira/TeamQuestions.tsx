// «Questions for the team» of the Scoping screen (worfy-jira ticket 09): one text with what the person asks the team, to copy.
// worfy writes nothing into Jira. What is copied is what stands in the field: placeholders too, and what the person changed.
import { useId, useState } from 'react'
import { PLACEHOLDER } from '../../shared/masking/placeholders'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'

const COPY_TOLD = { done: 'Copied.', failed: 'The text could not be copied. Select it in the field and copy it there.' } as const

export function TeamQuestions({ text: made, onOpenInJira, onClose }: { text: string; onOpenInJira: () => void; onClose: () => void }) {
  const [text, setText] = useState(made)
  const [told, setTold] = useState<keyof typeof COPY_TOLD | null>(null)
  const titleId = useId()
  const fieldId = useId()
  const hidden = new Set(text.match(PLACEHOLDER) ?? [])
  const copy = (): void => {
    // Absent where the page may not write to the clipboard.
    const clipboard = navigator.clipboard as Clipboard | undefined
    void (clipboard === undefined ? Promise.reject(new Error('no clipboard')) : clipboard.writeText(text)).then(
      () => setTold('done'),
      () => setTold('failed'),
    )
  }
  return (
    <Dialog open onClose={onClose} labelledBy={titleId} className="w-jira-dialog w-jira-dialog--wide" initialFocus={(dialog) => dialog.querySelector('textarea')}>
      <h2 id={titleId} className="w-jira__title">
        Questions for the team
      </h2>
      <p className="w-jira-dialog__text">worfy writes nothing in Jira. Copy the text and put it where your team talks. When the answer comes, choose it here.</p>
      <label className="w-jira__label" htmlFor={fieldId}>
        The text
      </label>
      <textarea
        id={fieldId}
        className="w-jira-area"
        rows={14}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setTold(null)
        }}
      />
      {hidden.size === 0 ? null : (
        <p className="w-jira-dialog__text">
          Masking put <span className="w-mono">{[...hidden].join(', ')}</span> in place of {hidden.size === 1 ? 'a value' : 'values'}. The text is copied with {hidden.size === 1 ? 'it' : 'them'}: write the {hidden.size === 1 ? 'value' : 'values'} in yourself if the team needs {hidden.size === 1 ? 'it' : 'them'}.
        </p>
      )}
      <div className="w-jira-dialog__buttons">
        <p className={told === 'failed' ? 'w-jira-error w-jira-dialog__told' : 'w-jira-muted w-jira-dialog__told'} role="status">
          {told === null ? '' : COPY_TOLD[told]}
        </p>
        <Button onClick={onClose}>Close</Button>
        <Button onClick={onOpenInJira}>Open in Jira</Button>
        <Button variant="primary" onClick={copy}>
          Copy
        </Button>
      </div>
    </Dialog>
  )
}

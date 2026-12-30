// The row "Owner key" of Settings → Diagnostics (worfy-insights ticket 12): the developer of worfy pastes the key of their server
// here, once. The row is on the page while there is a key, and while it was asked for from the Command palette. What is typed
// goes to main and is forgotten here; what main kept is never shown.
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { invoke, readableReason } from '../../ipc'
import { SettingRow } from '../../settings/controls'
import { useUnsavedEdits } from '../../settings/settings-window'
import { Button } from '../../theme/Button'
import { useKeptFocus } from '../../theme/kept-focus'
import { keyRowShown, ownerKeyRow } from './key-row'
import { followWeeks, useWeeks } from './store'
import './week.css'

export function OwnerKey(): ReactElement | null {
  useEffect(followWeeks, [])
  const shown = useWeeks(keyRowShown)
  const has = useWeeks((store) => store.has === true)
  // Remove takes its button away, and most often the whole row: the row that stands in the place then has the focus.
  useKeptFocus({ in: '.w-week-key', rows: '.w-setting-row:not([hidden])', or: () => null, afterClick: true })
  return shown ? <KeyRow has={has} /> : null
}

function KeyRow({ has }: { has: boolean }): ReactElement {
  const field = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [saved, setSaved] = useState(false)
  const [edits, setEdits] = useState<object | null>(null)
  useUnsavedEdits(edits)
  const type = (next: string): void => {
    setText(next)
    setEdits(next.trim() === '' ? null : {})
    setProblem(undefined)
    setSaved(false)
  }
  const send = async (key: string | null): Promise<void> => {
    setBusy(true)
    setProblem(undefined)
    setSaved(false)
    const result = await invoke('insights.week.setKey', key)
    setBusy(false)
    if (!result.ok) {
      setProblem(`${key === null ? 'Not removed' : 'Not kept'}: ${readableReason(result.error)}`)
      return
    }
    setText('')
    setEdits(null)
    setSaved(key !== null)
  }
  const save = (event?: FormEvent): void => {
    event?.preventDefault()
    if (text.trim() === '' || busy) return
    // Save is inactive from here on: the field has the focus, also to mend a key that was not kept.
    field.current?.focus()
    void send(text)
  }
  return (
    <SettingRow
      row={ownerKeyRow}
      description={
        <>
          {ownerKeyRow.description}
          <span className="w-insights-line" role="status">
            {saved ? 'The key is kept. Analytics is among the views now.' : has ? 'There is a key here. Remove also deletes the view and the numbers it has read.' : ''}
          </span>
          {problem === undefined ? null : (
            <span className="w-insights-line" role="alert">
              {problem}
            </span>
          )}
        </>
      }
      testId="settings-owner-key"
    >
      <form className="w-week-key" onSubmit={save}>
        <input
          ref={field}
          type="password"
          className="w-week-key__input"
          aria-label={ownerKeyRow.label}
          aria-invalid={problem !== undefined}
          placeholder={has ? 'Another key' : 'Paste the key'}
          autoComplete="off"
          spellCheck={false}
          data-start-field=""
          value={text}
          onChange={(event) => type(event.target.value)}
        />
        <Button variant="primary" disabled={busy || text.trim() === ''} onClick={() => save()}>
          Save
        </Button>
        {has ? (
          <Button variant="danger" quiet aria-disabled={busy} onClick={() => void send(null)}>
            Remove
          </Button>
        ) : null}
      </form>
    </SettingRow>
  )
}

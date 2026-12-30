// The row "Owner key" of Settings → Diagnostics (worfy-insights ticket 12): the developer of worfy pastes the key of his server
// here, once. The row is on the page while there is a key, and while it was asked for from the Command palette. What is typed
// goes to main and is forgotten here; what main kept is never shown.
import { useEffect, useState, type FormEvent, type ReactElement } from 'react'
import { invoke, readableReason } from '../../ipc'
import { SettingRow } from '../../settings/controls'
import { useUnsavedEdits } from '../../settings/settings-window'
import { Button } from '../../theme/Button'
import { keyRowShown, ownerKeyRow } from './key-row'
import { followWeeks, useWeeks } from './store'
import './week.css'

export function OwnerKey(): ReactElement | null {
  useEffect(followWeeks, [])
  const shown = useWeeks(keyRowShown)
  return shown ? <KeyRow /> : null
}

function KeyRow(): ReactElement {
  const has = useWeeks((store) => store.has === true)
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
  const save = (event: FormEvent): void => {
    event.preventDefault()
    if (text.trim() !== '' && !busy) void send(text)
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
        <Button variant="primary" disabled={busy || text.trim() === ''} onClick={() => void send(text)}>
          Save
        </Button>
        {has ? (
          <Button variant="danger" quiet disabled={busy} onClick={() => void send(null)}>
            Remove
          </Button>
        ) : null}
      </form>
    </SettingRow>
  )
}

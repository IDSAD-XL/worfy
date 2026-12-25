// Checkbox and RadioOption of the kit (worfy-polish ticket 363, ADR-0106): the own fields that stand in place of the
// native checkbox and radio. The mouse, Space, disabled, the name a screen reader reads; the test id lands on the control.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Checkbox } from '../../src/renderer/theme/kit/Checkbox'
import { RadioGroup, RadioOption } from '../../src/renderer/theme/kit/RadioGroup'

afterEach(cleanup)

const checked = (element: HTMLElement): string | null => element.getAttribute('aria-checked')

function Box({ onChange, ...props }: { onChange?: (on: boolean) => void; disabled?: boolean; 'aria-label'?: string; initial?: boolean }) {
  const { initial = false, ...rest } = props
  const [on, setOn] = useState(initial)
  return (
    <Checkbox
      {...rest}
      checked={on}
      onCheckedChange={(next) => {
        onChange?.(next)
        setOn(next)
      }}
      data-testid="box"
    >
      Enabled
    </Checkbox>
  )
}

describe('Checkbox', () => {
  it('a click on the box or on its text ticks it once, the next one unticks it', () => {
    const onChange = vi.fn()
    render(<Box onChange={onChange} />)
    const box = screen.getByRole('checkbox', { name: 'Enabled' })
    expect(checked(box)).toBe('false')
    fireEvent.click(screen.getByText('Enabled'))
    expect(checked(box)).toBe('true')
    fireEvent.click(box)
    expect(checked(box)).toBe('false')
    expect(onChange.mock.calls).toEqual([[true], [false]])
  })

  it('is one native button, a Tab stop with the test id: Space presses it, Enter does not', () => {
    const onChange = vi.fn()
    render(<Box onChange={onChange} />)
    const box = screen.getByTestId('box')
    expect([box.tagName, box.getAttribute('type'), box.getAttribute('role'), box.tabIndex]).toEqual(['BUTTON', 'button', 'checkbox', 0])
    act(() => box.focus())
    // The browser turns Space on a native button into a click, unless the key down is taken; jsdom does not.
    expect(fireEvent.keyDown(box, { key: ' ' })).toBe(true)
    expect(fireEvent.keyUp(box, { key: ' ' })).toBe(true)
    expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('disabled: no click changes it, and it says so', () => {
    const onChange = vi.fn()
    render(<Box disabled initial onChange={onChange} />)
    const box = screen.getByRole('checkbox', { name: 'Enabled' }) as HTMLButtonElement
    expect(box.disabled).toBe(true)
    fireEvent.click(box)
    fireEvent.click(screen.getByText('Enabled'))
    expect(onChange).not.toHaveBeenCalled()
    expect(checked(box)).toBe('true')
  })

  it('a screen reader finds one checkbox, named by its text or by a longer aria-label', () => {
    const { rerender } = render(<Box />)
    expect(screen.getAllByRole('checkbox')).toEqual([screen.getByRole('checkbox', { name: 'Enabled' })])
    rerender(<Box aria-label="Enabled in this Project: Jira" />)
    expect(screen.getAllByRole('checkbox')).toEqual([screen.getByRole('checkbox', { name: 'Enabled in this Project: Jira' })])
  })
})

describe('RadioOption', () => {
  function Ways() {
    const [way, setWay] = useState<'token' | 'page'>('token')
    return (
      <RadioGroup aria-label="Sign-in" value={way} onValueChange={setWay}>
        <RadioOption value="token">Token</RadioOption>
        <RadioOption value="page">Sign in with the server</RadioOption>
      </RadioGroup>
    )
  }

  it('is a radio of its group, named by its text; a click on the text chooses it', () => {
    render(<Ways />)
    const token = screen.getByRole('radio', { name: 'Token' })
    const page = screen.getByRole('radio', { name: 'Sign in with the server' })
    expect([checked(token), checked(page)]).toEqual(['true', 'false'])
    fireEvent.click(screen.getByText('Sign in with the server'))
    expect([checked(token), checked(page)]).toEqual(['false', 'true'])
  })

  // worfy-polish ticket 365: the modes of Connect project and the GitHub accounts.
  it('`card` draws it as a card, named by all of its text; choosing it changes only colours, so nothing moves', () => {
    render(
      <RadioGroup aria-label="Mode" value="silent" onValueChange={() => undefined}>
        <RadioOption card value="silent" className="own">
          Silent mode
        </RadioOption>
        <RadioOption value="full">Full mode</RadioOption>
      </RadioGroup>,
    )
    expect(screen.getAllByRole('radio').map((radio) => radio.className)).toEqual(['w-choice w-choice--card own', 'w-choice'])
    const css = readFileSync(join(import.meta.dirname, '../../src/renderer/theme/kit/choice.css'), 'utf8')
    const chosen = /\.w-choice--card\[aria-checked='true'\] \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect([...chosen.matchAll(/^\s*([a-z-]+):/gmu)].map((found) => found[1])).toEqual(['border-color', 'background'])
  })
})

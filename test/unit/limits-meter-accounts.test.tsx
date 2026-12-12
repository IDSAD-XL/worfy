import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { limitSections, type LimitsState, type LimitsView } from '../../src/shared/agent/limits'
import { LimitsMeterView } from '../../src/renderer/shell/toolbar/LimitsMeter'

// The Limits of two Claude Code accounts in the toolbar (worfy-accounts ticket 07; owner's decision 9): a section per
// account with its label, never an e-mail; with one account per Vendor the panel is as it was. The accounts are made up.
const AT = Date.UTC(2026, 9, 5, 5, 0)
const TZ = 'UTC'
const RESET = 1791184200

const state = (utilization: number): LimitsState => ({ windows: { five_hour: { utilization, resetsAt: RESET, status: 'allowed', receivedAt: AT, source: 'sdk' } } })

const single: LimitsView = { claude: state(0.3), vendors: {} }
const twoAccounts: LimitsView = {
  claude: state(0.3),
  vendors: {},
  accounts: [
    { account: 'claude-first', vendor: 'claude', label: 'Personal', claude: state(0.3) },
    { account: 'work0000example', vendor: 'claude', label: 'Work', claude: state(0.9) },
  ],
}

afterEach(cleanup)

describe('limitSections with Vendor accounts', () => {
  it('gives one section per Claude Code account, named with its label, each with its own bars', () => {
    const sections = limitSections(twoAccounts, AT, { timeZone: TZ })
    expect(sections?.map(({ vendor, account, label, name }) => ({ vendor, account, label, name }))).toEqual([
      { vendor: 'claude', account: 'claude-first', label: 'Personal', name: 'Claude Code · Personal' },
      { vendor: 'claude', account: 'work0000example', label: 'Work', name: 'Claude Code · Work' },
    ])
    expect(sections?.map((section) => section.bars[0]?.percent)).toEqual([30, 90])
  })

  it('keeps the one section of a Vendor with one account, without a label', () => {
    const sections = limitSections(single, AT, { timeZone: TZ })
    expect(sections?.map(({ account, label, name }) => ({ account, label, name }))).toEqual([{ account: null, label: null, name: 'Claude Code' }])
  })
})

describe('LimitsMeterView with Vendor accounts', () => {
  it('draws a section per account with its label; the first keeps its test ids', () => {
    render(<LimitsMeterView state={twoAccounts} now={AT} timeZone={TZ} />)
    expect(screen.getByRole('group', { name: 'Claude Code · Personal limits' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Claude Code · Work limits' })).toBeTruthy()
    expect(screen.getByTestId('limits-claude-label').textContent).toBe('Personal')
    expect(screen.getByTestId('limits-claude-work0000example-label').textContent).toBe('Work')
    expect(screen.getByTestId('limit-five_hour').textContent).toContain('30')
    expect(screen.getByTestId('limit-claude-work0000example-five_hour').textContent).toContain('90')
    expect(screen.getByRole('group', { name: 'Limits' }).textContent).not.toContain('@')
  })

  it('draws no label while each Vendor has one account', () => {
    render(<LimitsMeterView state={single} now={AT} timeZone={TZ} />)
    expect(screen.queryByTestId('limits-claude-label')).toBeNull()
    expect(screen.getByRole('group', { name: 'Claude Code limits' })).toBeTruthy()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Check, FirstRunReport } from '../../src/shared/ipc/first-run'
import { XCODE_LICENSE_COMMAND } from '../../src/shared/health/xcode-license'
import { createXcodeLicenseToast, XCODE_LICENSE_TOAST_KEY } from '../../src/renderer/shell/xcode-license-toast'
import { dismissToast, pressToastAction, resetToasts, toasts } from '../../src/renderer/toast/toasts'
import { ms } from '../time-scale'

// worfy-polish ticket 593: the license of Xcode stops git, and the window says it once, with the command and what it
// accepts; the message goes by itself when the row `git` of Health passes.

const git = (status: Check['status'], command: string | null = null): FirstRunReport => ({
  checkedAt: '2026-12-30T10:00:00.000Z',
  checks: [{ id: 'git', group: 'Command-line tools', title: 'git', status, severity: 'critical', detail: '', hint: '', command, actions: [] }],
})
const STOPPED = git('fail', XCODE_LICENSE_COMMAND)
const shown = () => toasts.getState().toasts.filter((each) => each.key === XCODE_LICENSE_TOAST_KEY)

const writeText = vi.fn<(text: string) => Promise<void>>()
beforeEach(() => {
  resetToasts()
  writeText.mockReset().mockResolvedValue()
  vi.stubGlobal('navigator', { clipboard: { writeText } })
})
afterEach(() => vi.unstubAllGlobals())

describe('the message that the license of Xcode stops git', () => {
  it('is one toast for any number of reports; it names the command and what it accepts, and goes once git works', () => {
    const follow = createXcodeLicenseToast(() => undefined)
    follow(STOPPED)
    follow({ ...STOPPED, checkedAt: '2026-12-30T10:01:00.000Z' })
    expect(shown()).toHaveLength(1)
    expect(shown()[0]!.text).toContain('sudo xcodebuild -license accept')
    expect(shown()[0]!.text).toContain("accepts Apple's license")
    follow(git('ok'))
    expect(shown()).toHaveLength(0)
  })

  it('closed by the person it stays away until git has worked again', () => {
    const follow = createXcodeLicenseToast(() => undefined)
    follow(STOPPED)
    dismissToast(XCODE_LICENSE_TOAST_KEY)
    follow({ ...STOPPED })
    // A check that gave no answer in time is no sign that git works.
    follow(git('unknown'))
    follow(STOPPED)
    expect(shown()).toHaveLength(0)
    follow(git('ok'))
    follow(STOPPED)
    expect(shown()).toHaveLength(1)
  })

  it('copies the command, comes back when the clipboard refuses, and opens Health', async () => {
    const openHealth = vi.fn()
    createXcodeLicenseToast(openHealth)(STOPPED)
    expect(shown()[0]!.actions?.map((each) => each.label)).toEqual(['Copy command', 'Open Health'])
    writeText.mockRejectedValueOnce(new Error('no clipboard'))
    pressToastAction(XCODE_LICENSE_TOAST_KEY, 0)
    expect(writeText).toHaveBeenCalledWith('sudo xcodebuild -license accept')
    await vi.waitFor(() => expect(shown()).toHaveLength(1), { timeout: ms(10_000) })
    pressToastAction(XCODE_LICENSE_TOAST_KEY, 1)
    expect(openHealth).toHaveBeenCalledTimes(1)
  })

  it('another failure of git, or a report without the row, brings no toast', () => {
    const follow = createXcodeLicenseToast(() => undefined)
    follow(git('fail', 'brew install git'))
    follow({ checkedAt: '2026-12-30T10:00:00.000Z', checks: [] })
    expect(shown()).toHaveLength(0)
  })
})

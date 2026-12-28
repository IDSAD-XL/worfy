// «Leave with unsaved changes?» (worfy-polish ticket 536): the window before a change that closes the pages of the
// Project's Browsers while one may lose something (leave-question.ts). It names each Browser by its profile and the
// address of its page, and says of a page that gave no answer just that. Esc stays; a press beside the window does
// nothing, because the second click of a double click on a Project falls there.
import { useEffect, useRef } from 'react'
import type { LeavingBrowser } from '../../shared/ipc/browser'
import { MachineDialogFrame } from '../machines/ChangeAddressDialog'
import { dialogStyles } from '../machines/machine-dialogs'
import { Button } from '../theme/Button'
import { startAsking, useLeaveQuestionView, type LeaveWay } from './leave-question'

const WORDS: Record<LeaveWay, { title: string; closes: string; leave: string }> = {
  open: { title: 'Leave with unsaved changes?', closes: 'Opening another Project closes the pages of this one.', leave: 'Leave and lose the changes' },
  remove: { title: 'Remove with unsaved changes?', closes: 'Removing the Project closes its pages.', leave: 'Remove and lose the changes' },
}

const nameOf = ({ profile, address }: LeavingBrowser): string => [profile ?? 'Browser', address].filter((part) => part !== null).join(', ')

/** «admin, https://shop.example/form». A page that gave no answer says so. */
function Browsers({ browsers }: { browsers: readonly LeavingBrowser[] }) {
  return (
    <ul style={{ margin: '0 0 var(--space-3)', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', overflowWrap: 'anywhere', maxHeight: '40vh', overflowY: 'auto' }} data-testid="leave-browsers">
      {browsers.map((browser) => (
        <li key={browser.nodeId}>
          {nameOf(browser)}
          {browser.unsaved ? '' : ' (the page did not answer, so worfy does not know)'}
        </li>
      ))}
    </ul>
  )
}

export function LeaveQuestion() {
  const question = useLeaveQuestionView()
  const stay = useRef<HTMLButtonElement>(null)
  useEffect(startAsking, [])
  if (question === null) return null
  const { way, browsers, answer } = question
  const words = WORDS[way]
  return (
    // Stay first: Enter right after opening loses nothing.
    <MachineDialogFrame title={words.title} testId="leave-question" onClose={() => answer(false)} initialFocus={() => stay.current} closeOnBackdrop={false}>
      <p style={{ ...dialogStyles.text, margin: '0 0 var(--space-3)' }}>
        {words.closes} {browsers.length === 1 ? 'What was typed in this Browser may be lost:' : 'What was typed in these Browsers may be lost:'}
      </p>
      <Browsers browsers={browsers} />
      <div style={dialogStyles.actions}>
        <span style={{ flex: 1 }} />
        <Button ref={stay} onClick={() => answer(false)}>
          Stay
        </Button>
        <Button variant="primary" onClick={() => answer(true)}>
          {words.leave}
        </Button>
      </div>
    </MachineDialogFrame>
  )
}

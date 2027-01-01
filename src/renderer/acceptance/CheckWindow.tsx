// The place of a check whose place is a screen of worfy (worfy-guided-acceptance ticket 06): it opens in a second worfy on made-up data,
// so what stands here is the way to it — the button, that it opens, that it is open, that the person closed it. The steps
// and the answers stand in both windows; the one here counts from the moment the other shows the view.
import { useEffect, useEffectEvent } from 'react'
import type { SittingCheck } from '../../shared/ipc/acceptance'
import { Button } from '../theme/Button'
import { openCheckWindow, useCheckCopy } from './useCheckCopy'
import { oneClick } from './useSitting'

const TEXT = {
  none: { title: 'This check opens in a second worfy', text: 'Its data is made up: none of your Projects and Sessions is in it.', button: 'Open the check window' },
  opening: { title: 'The check window opens', text: 'worfy lays out the made-up data and starts a second window. It takes a few seconds.', button: 'Opening…' },
  shown: { title: 'The check is open in the second window', text: 'Look at it there. Answer there or here, and both go on with the next check.', button: 'Bring it to the front' },
  closed: { title: 'The check window is closed', text: 'The check has no answer from there.', button: 'Open it again' },
} as const

export function CheckWindow({ check, onShown }: { check: SittingCheck; onShown: (commit: string | null) => void }) {
  const copy = useCheckCopy()
  const state = copy?.check === check.id ? (copy.state ?? 'none') : 'none'
  const { title, text, button } = TEXT[state]
  const shown = useEffectEvent(() => onShown(copy?.build || null))
  useEffect(() => {
    if (state === 'shown') shown()
  }, [state])
  return (
    <div className="w-sitting-window" data-testid="sitting-window" data-state={state} role="status" aria-busy={state === 'opening' || undefined}>
      <h3 className="w-sitting-window__title">{title}</h3>
      <p className="w-acc-muted">{text}</p>
      <Button
        variant={state === 'shown' || state === 'opening' ? 'secondary' : 'primary'}
        className="w-sitting-big"
        aria-disabled={state === 'opening'}
        title={state === 'opening' ? 'The window is on its way' : undefined}
        onClick={oneClick(() => void openCheckWindow(check))}
        data-testid="sitting-open-window"
      >
        {button}
      </Button>
    </div>
  )
}

import { showToast } from './toasts'

/** A toast with a button that copies `lost`, a person's text that is nowhere else now: it comes back when the clipboard refuses. */
export function offerCopy(toast: { key: string; text: string; label: string }, lost: string): void {
  const run = (): void => void navigator.clipboard.writeText(lost).catch(() => offerCopy(toast, lost))
  showToast({ kind: 'action', key: toast.key, text: toast.text, actions: [{ label: toast.label, run }] })
}

// The second worfy of a check of a screen, as the Acceptance view follows it (worfy-guided-acceptance ticket 06): main opens and closes the
// window (src/main/acceptance/check-copy-driver.ts) and says which check stands in it. An answer given there reaches the
// Sitting in main; here the view goes on from that check as it does after an answer of its own.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { SittingCheck } from '../../shared/ipc/acceptance'
import type { CheckCopyState } from '../../shared/ipc/check-copy'
import { invoke, readableReason, subscribe } from '../ipc'
import { showToast } from '../toast/toasts'
import { checksOf, goOnFrom, useSittingStore } from './useSitting'

const useCheckCopyStore = create<{ copy: CheckCopyState | null }>(() => ({ copy: null }))

function take(copy: CheckCopyState): void {
  useCheckCopyStore.setState({ copy })
  if (copy.left === null) return
  const { state, view, at } = useSittingStore.getState()
  const left = checksOf(state).find(({ id }) => id === copy.left)
  // The person looks at another check, or at the list: they stay there.
  if (left !== undefined && view === 'check' && at === left.id) goOnFrom(left)
}

let started = false

function start(): void {
  if (started) return
  started = true
  try {
    subscribe('checkCopy.changed', take)
  } catch (error) {
    console.error('checkCopy.changed: cannot subscribe', error)
  }
  // "Finish later", the list and the summary: the second window goes with the checks.
  useSittingStore.subscribe((now, before) => {
    if (before.view === 'check' && now.view !== 'check' && (useCheckCopyStore.getState().copy?.check ?? null) !== null) void invoke('checkCopy.close')
  })
  void invoke('checkCopy.get').then((result) => {
    // An event is newer than the answer to this call.
    if (result.ok) useCheckCopyStore.setState(({ copy }) => ({ copy: copy ?? result.value }))
  })
}

/** What stands in the second window; null until main has said it. The first call starts the reading. */
export function useCheckCopy(): CheckCopyState | null {
  useEffect(start, [])
  return useCheckCopyStore(({ copy }) => copy)
}

/** Opens the second window for the check, or brings it to the front with it. */
export async function openCheckWindow({ id }: SittingCheck): Promise<void> {
  const result = await invoke('checkCopy.open', { check: id })
  if (!result.ok) showToast({ kind: 'error', text: readableReason(result.error) })
}

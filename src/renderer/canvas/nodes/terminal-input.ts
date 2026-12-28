// How a view sends what the person typed or pasted (worfy-polish ticket 527): a call of `terminal.input` takes at most
// TERMINAL_INPUT_LIMIT characters, and a paste may hold more.
import type { IpcResult } from '../../../shared/ipc/channels'
import { inputPieces } from '../../../shared/ipc/terminal'

/**
 * Sends `data` with `send`, in pieces a call takes. All of them go at once, in their order: what is typed right after a
 * long paste goes after it. `refused` is told once, with the first error.
 */
export function sendInput(data: string, send: (piece: string) => Promise<IpcResult<void>>, refused: (error: string) => void): void {
  let told = false
  for (const piece of inputPieces(data)) {
    void send(piece).then((result) => {
      if (result.ok || told) return
      told = true
      refused(result.error)
    })
  }
}

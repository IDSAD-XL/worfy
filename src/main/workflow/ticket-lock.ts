// The lock every writer of a Ticket file holds from reading it to writing it (harness/lib/ticket-lock.cjs), for worfy's
// own edits of one in Silent mode (src/main/ipc/epic-edit.ts): `bin/ticket`, which claims, blocks and closes a Ticket,
// takes the same. The code is the bundled Harness's, not a second one here. The lock lies in the Harness home, never in the Workflow folder.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { bundledHarnessDir } from '../harness/bundled'
import { currentHarness } from '../harness/locate'

interface TicketLock {
  takeTicketLock(file: string, options: { home: string; waitMs: number }): { release(): void } | null
}

/** How long another writer is waited for: a person looks at the screen, so less than the 30 s of `bin/ticket`. */
const WAIT_MS = 10_000
const PAUSE_MS = 50

/** Runs `job` with the lock of the Ticket at `file` held. The wait for another writer does not block main's thread. */
export async function withTicketLock<T>(file: string, job: () => Promise<T>, harnessDir: string = bundledHarnessDir()): Promise<T> {
  const { takeTicketLock } = createRequire(import.meta.url)(join(harnessDir, 'lib', 'ticket-lock.cjs')) as TicketLock
  const home = currentHarness().harnessHome
  const until = Date.now() + WAIT_MS
  let lock = takeTicketLock(file, { home, waitMs: 0 })
  while (lock === null) {
    if (Date.now() >= until) throw new Error(`${file}: another command is writing this Ticket; nothing was written, try again`)
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS))
    lock = takeTicketLock(file, { home, waitMs: 0 })
  }
  try {
    return await job()
  } finally {
    lock.release()
  }
}

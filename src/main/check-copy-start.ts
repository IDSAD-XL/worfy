// The first of the app's own modules src/main/index.ts loads: a worfy with the mark of a Check copy over anything but its
// own folders and stand-ins (check-copy-mode.ts) ends here, before a store of worfy is made over the data folder, a folder is
// set or a lock taken. No error window: the worfy that starts a copy reads the reason from its stderr.
import { app } from 'electron'
import { checkCopyRefusal } from './check-copy-mode'

const refusal = checkCopyRefusal()

/** Whether this start is refused: true only for what is still loaded while the process ends. */
export const checkCopyRefused = refusal !== null

if (refusal !== null) {
  console.error(`[worfy] ${refusal}`)
  app.exit(1)
}

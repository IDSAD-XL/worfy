// The setup file of every project of the run (vitest.config.ts): a test file that leaves a folder in the temporary folder
// of the machine fails (test/temp-folders.ts). It stands first among the setup files: the hooks after a file run in the
// reverse order, so this one comes after all that remove folders.
//
// shortcut: not on Windows, where a process that has just ended may hold its folder a moment longer; redo when a whole run
// on Windows was measured to leave none.
import { afterAll } from 'vitest'
import { noteTempFolders } from './temp-folders'

if (process.platform !== 'win32') {
  const folders = noteTempFolders()
  afterAll(() => {
    const left = folders.takeLeft()
    folders.stop()
    if (left.length === 0) return
    throw new Error(
      `this test file left ${left.length} folder${left.length === 1 ? '' : 's'} in the temporary folder:\n${left.join('\n')}\n` +
        'Remove each with removeTestTree (test/remove.ts), after the last write into it: saveLayoutNow() for a layout.json.',
    )
  })
}

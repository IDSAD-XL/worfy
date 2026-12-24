// An Electron app that is one blank window and nothing of worfy: it leaves with exit code 0 once the
// window is ready to show (its first paint is done). test/e2e/blank-start.ts times it, as the measure of
// a machine's speed that no change of worfy can move. The first argument is its app data folder.
import process from 'node:process'
import { app, BrowserWindow } from 'electron'

app.setPath('userData', process.argv[2])
app
  .whenReady()
  .then(() => {
    const window = new BrowserWindow({ width: 1280, height: 800, show: false })
    window.once('ready-to-show', () => app.exit(0))
    return window.loadURL('data:text/html,<p>blank</p>')
  })
  .catch(() => app.exit(1))

// The probe window: an Electron app without a line of worfy that opens one hidden window, has its page draw
// the same boxes every time, and leaves with exit code 0 after the frame that shows them. The time of the whole
// process says how fast the machine is (test/e2e/probe-start.ts). The first argument is its app data folder.
// Its work is what RUNNER_PROBE (test/e2e/runner-reference-start.ts) was measured with: a change here needs new numbers there.
import process from 'node:process'
import { app, BrowserWindow } from 'electron'

/** Runs in the page: 6 lists of 1500 small boxes, each laid out, then the next frame. */
const DRAW = `new Promise((done) => {
  for (let round = 0; round < 6; round += 1) {
    const list = document.createElement('div')
    list.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px'
    for (let n = 0; n < 1500; n += 1) {
      const box = document.createElement('div')
      box.style.cssText = 'padding:4px;border:1px solid;border-radius:4px;display:grid'
      box.innerHTML = '<b>Card ' + n + '</b><span>' + JSON.stringify({ n, round }) + '</span>'
      list.append(box)
    }
    document.body.replaceChildren(list)
    list.getBoundingClientRect()
  }
  requestAnimationFrame(() => done(true))
})`

app.setPath('userData', process.argv[2])
app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({ width: 1280, height: 800, show: false })
    await window.loadURL('data:text/html,<body></body>')
    await window.webContents.executeJavaScript(DRAW)
    app.exit(0)
  })
  .catch(() => app.exit(1))

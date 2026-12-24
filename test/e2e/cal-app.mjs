// Temporary (worfy-polish ticket 399): candidates for the measure of a machine's speed.
import { createRequire } from 'node:module'
import process from 'node:process'
import { app, BrowserWindow } from 'electron'

const [, , userData, mode] = process.argv
app.setPath('userData', userData)
if (mode === 'typescript') {
  createRequire(import.meta.url)('typescript')
  app.exit(0)
} else if (mode === 'ready') {
  void app.whenReady().then(() => app.exit(0))
} else {
  void app.whenReady().then(async () => {
    const window = new BrowserWindow({ width: 1280, height: 800, show: false })
    await window.loadURL('data:text/html,<body></body>')
    const took = await window.webContents.executeJavaScript(`new Promise((done) => {
      const from = performance.now()
      let boxes = 0
      for (let round = 0; round < 6; round += 1) {
        const list = document.createElement('div')
        list.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px'
        for (let n = 0; n < 1500; n += 1) {
          const card = document.createElement('div')
          card.style.cssText = 'padding:4px;border:1px solid;border-radius:4px;display:grid'
          card.innerHTML = '<b>Card ' + n + '</b><span>' + JSON.stringify({ n, round }) + '</span>'
          list.append(card)
        }
        document.body.replaceChildren(list)
        boxes += list.getBoundingClientRect().height
      }
      requestAnimationFrame(() => done(Math.round(performance.now() - from)))
      setTimeout(() => done(-1), 20000)
    })`)
    process.stdout.write(`page=${took}\n`)
    app.exit(0)
  })
}

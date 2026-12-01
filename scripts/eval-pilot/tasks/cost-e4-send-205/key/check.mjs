// The key of this task: run by the scorer in a copy of the run's working folder (score.json, check
// "key"), inside the task image; the agent never sees it. Exit 0 when the edit does what was asked.
/* global console */
import assert from 'node:assert'
import http from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'

const express = createRequire(join(process.cwd(), 'index.js'))('./')

function get(app, path, headers) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      http
        .get({ host: '127.0.0.1', port: server.address().port, path, headers }, (res) => {
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (d) => (body += d))
          res.on('end', () => server.close(() => resolve({ status: res.statusCode, headers: res.headers, body })))
        })
        .on('error', (error) => server.close(() => reject(error)))
    })
  })
}

async function main() {
  const app = express()
  app.get('/reset', (req, res) => res.status(205).send('hello'))
  app.get('/ok', (req, res) => res.status(200).send('hello'))
  const reset = await get(app, '/reset')
  assert.strictEqual(reset.status, 205)
  assert.strictEqual(reset.body, '')
  assert.strictEqual(reset.headers['content-length'], '0')
  const ok = await get(app, '/ok')
  assert.strictEqual(ok.body, 'hello')
}

main().then(
  () => console.log('key: ok'),
  (error) => {
    console.error('key: ' + error.message)
    process.exit(1)
  },
)

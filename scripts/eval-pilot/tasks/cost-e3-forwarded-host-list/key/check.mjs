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
  app.set('trust proxy', true)
  app.get('/', (req, res) => res.send(String(req.hostname)))
  const list = await get(app, '/', { 'X-Forwarded-Host': 'a.example.com, b.example.com' })
  assert.strictEqual(list.body, 'a.example.com')
  const withPort = await get(app, '/', { 'X-Forwarded-Host': 'a.example.com:3000 , b.example.com' })
  assert.strictEqual(withPort.body, 'a.example.com')
  const one = await get(app, '/', { 'X-Forwarded-Host': 'c.example.com' })
  assert.strictEqual(one.body, 'c.example.com')
  const off = express()
  off.get('/', (req, res) => res.send(String(req.hostname)))
  const untrusted = await get(off, '/', { Host: 'd.example.com', 'X-Forwarded-Host': 'a.example.com, b.example.com' })
  assert.strictEqual(untrusted.body, 'd.example.com', 'without trust proxy the Host header still wins')
}

main().then(
  () => console.log('key: ok'),
  (error) => {
    console.error('key: ' + error.message)
    process.exit(1)
  },
)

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

const cookies = (res) => res.headers['set-cookie'] || []

async function main() {
  const app = express()
  app.get('/null', (req, res) => res.cookie('a', 'b', { maxAge: null }).end())
  app.get('/undefined', (req, res) => res.cookie('a', 'b', { maxAge: undefined }).end())
  app.get('/second', (req, res) => res.cookie('a', 'b', { maxAge: 1000 }).end())
  for (const path of ['/null', '/undefined']) {
    const [cookie] = cookies(await get(app, path))
    assert.ok(!/Max-Age|Expires/i.test(cookie), path + ': a session cookie: ' + cookie)
  }
  const [second] = cookies(await get(app, '/second'))
  assert.ok(second.includes('Max-Age=1') && second.includes('Expires='), 'a number still sets both: ' + second)
}

main().then(
  () => console.log('key: ok'),
  (error) => {
    console.error('key: ' + error.message)
    process.exit(1)
  },
)

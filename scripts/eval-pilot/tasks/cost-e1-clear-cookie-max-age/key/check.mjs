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
  app.get('/max-age', (req, res) => res.clearCookie('sid', { maxAge: 60000 }).end())
  app.get('/path', (req, res) => res.clearCookie('sid', { path: '/admin' }).end())
  const withMaxAge = cookies(await get(app, '/max-age'))
  assert.strictEqual(withMaxAge.length, 1, 'one Set-Cookie')
  assert.ok(withMaxAge[0].includes('Expires=Thu, 01 Jan 1970 00:00:00 GMT'), 'the cookie is cleared: ' + withMaxAge[0])
  assert.ok(!/Max-Age/i.test(withMaxAge[0]), 'no Max-Age: ' + withMaxAge[0])
  const withPath = cookies(await get(app, '/path'))
  assert.ok(withPath[0].includes('Path=/admin') && withPath[0].includes('Expires=Thu, 01 Jan 1970'), 'other options still apply: ' + withPath[0])
}

main().then(
  () => console.log('key: ok'),
  (error) => {
    console.error('key: ' + error.message)
    process.exit(1)
  },
)

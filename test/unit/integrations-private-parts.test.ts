// Which parts of an Integration's address or command are hidden (worfy-polish ticket 523,
// src/main/integrations/private-parts.ts). The keys are made up. What a Linked machine gets over its channels is
// test/contract/integrations-linked-machine.test.ts, the errors test/contract/integrations-key-in-address.test.ts.
import { expect, it } from 'vitest'
import { keysOf } from '../../src/main/integrations/private-parts'

const http = (url: string): string[] => keysOf({ kind: 'http', url })
const stdio = (args: string[], env: Record<string, string> = {}): string[] => keysOf({ kind: 'stdio', command: 'npx', args, env, secretEnv: [] })

it.each<[string, string[]]>([
  ['https://mcp.example.com/mcp?apiKey=onlyletters', ['onlyletters']],
  ['https://mcp.example.com/mcp?k=q3f1a9c77d2a84e60', ['q3f1a9c77d2a84e60']],
  // As it stands and decoded: a service quotes either.
  ['https://mcp.example.com/mcp?token=ab%2Fcd%2Bef', ['ab%2Fcd%2Bef', 'ab/cd+ef']],
  ['https://mcp.example.com/mcp?NzA1ZTFhOTk2ZDAy', ['NzA1ZTFhOTk2ZDAy']],
  ['https://mcp.example.com/s/NzA1ZTFhOTk2ZDAy/mcp', ['NzA1ZTFhOTk2ZDAy']],
  ['https://me:open-sesame@mcp.example.com/mcp', ['open-sesame']],
  ['https://51c0e7b2a9ff@mcp.example.com/mcp', ['51c0e7b2a9ff']],
  ['https://mcp.example.com/mcp#token=frag77aa', ['frag77aa']],
  // A key of base64 ends with «=»: named, without a name, encoded, in the path.
  ['https://mcp.example.com/mcp?token=NzA1ZTFhOTk2ZDAy==', ['NzA1ZTFhOTk2ZDAy==']],
  ['https://mcp.example.com/mcp?NzA1ZTFhOTk2ZDAy==', ['NzA1ZTFhOTk2ZDAy==']],
  ['https://mcp.example.com/mcp?NzA1ZTFhOTk2ZDAy=', ['NzA1ZTFhOTk2ZDAy=']],
  ['https://mcp.example.com/mcp?token=NzA1ZTFhOTk2ZDAy%3D%3D', ['NzA1ZTFhOTk2ZDAy%3D%3D', 'NzA1ZTFhOTk2ZDAy==']],
  ['https://mcp.example.com/s/NzA1ZTFhOTk2ZDAy==/mcp', ['NzA1ZTFhOTk2ZDAy==']],
  // A part of the path with a colon: the key is what looks like one.
  ['https://mcp.example.com/bot51907:AAc40bd1177e93x/mcp', ['AAc40bd1177e93x']],
  // Nothing of an ordinary address: its text would lose words.
  ['https://mcp.example.com/v1/mcp?transport=streamable&v=2', []],
])('the keys of the address %s', (url, keys) => {
  expect(http(url)).toEqual(keys)
})

it('the keys of the arguments: named by the option, in an address, by their look; an ordinary argument is none', () => {
  expect(stdio(['-y', '@modelcontextprotocol/server-postgres', '--port', '8080', '--verbose', '/srv/data/2024-reports-archive'])).toEqual([])
  expect(stdio(['--api-key', 'onlyletters'])).toEqual(['onlyletters'])
  expect(stdio(['--api-key=onlyletters'])).toEqual(['onlyletters'])
  expect(stdio(['--token', '--verbose'])).toEqual([])
  expect(stdio(['postgres://app:open-sesame@db.example.com/shop'])).toEqual(['open-sesame'])
  expect(stdio(['--url=https://db.example.com/?key=onlyletters'])).toEqual(['onlyletters'])
  expect(stdio(['--header', '"X-Key:', 'c40bd1177e93"'])).toEqual(['c40bd1177e93'])
})

it('a key that ends with «=» or has one inside, in the arguments and the variables; a value of an ordinary option is none', () => {
  const key = 'NzA1ZTFhOTk2ZDAy=='
  for (const args of [['--token', key], [`--token=${key}`], [key], ['--header', `X-Api-Key=${key}`]]) expect(stdio(args)).toEqual([key])
  expect(stdio([], { SEARCH_TOKEN: key, LICENCE: key })).toEqual([key])
  expect(stdio(['--password', 'open=sesame'])).toEqual(['open=sesame'])
  expect(stdio(['--transport=http2', 'MODE=production1'])).toEqual([])
})

it('a header given as one argument: its value, and what stands after «Bearer»; the word stays', () => {
  for (const args of [['--header', 'x-api-key:onlyletters'], ['--header', 'X-Api-Key: onlyletters'], ['--header=x-api-key: "onlyletters"']]) expect(stdio(args)).toEqual(['onlyletters'])
  expect(stdio(['-H', 'Authorization: Bearer onlyletters'])).toEqual(['Bearer onlyletters', 'onlyletters'])
  expect(stdio(['--image', 'node:20', '--listen', 'localhost:8080'])).toEqual([])
})

it('the keys of the variables, by their names and by their look', () => {
  expect(stdio([], { LOG_LEVEL: 'debug', DB_PASSWORD: 'open', HOST: 'db.example.com', LICENCE: 'c40bd1177e93' })).toEqual(['c40bd1177e93', 'open'])
})

it('the longest key first: one that holds another is hidden whole', () => {
  expect(stdio(['--key', 'c40bd1177e93', '--token', 'c40bd1177e93-long'])).toEqual(['c40bd1177e93-long', 'c40bd1177e93'])
})

it('an argument of 100 000 characters, equal or with an address in an address, is read at once', () => {
  const started = performance.now()
  for (const text of ['a', '1', '"', '=', '/', '-', '%', ':', ' ', 'a=', 'a:', 'https://a/?a=', 'https://a/?a%3D=']) stdio([text.repeat(100_000 / text.length)], { KEY: text.repeat(100_000 / text.length) })
  expect(performance.now() - started).toBeLessThan(5_000)
})

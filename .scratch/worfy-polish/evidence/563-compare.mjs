// What a Code story loses when the model reads no file itself (worfy-polish 563). For each PR it makes the two requests
// worfy itself would send, without Masking and with it (level "Secrets"), and compares them:
//
//   node .scratch/worfy-polish/evidence/563-compare.mjs <out folder> <PR> [<PR>...]          sizes only, nothing is sent
//   node .scratch/worfy-polish/evidence/563-compare.mjs <out folder> <PR> [<PR>...] --pay    also asks Claude Code: PAID
//
// The first form also says of the Code story the PR itself brought (.scratch/<epic>/stories/) which quoted lines the masked
// request holds. The second writes both stories of each PR as JSON into the out folder; at most MAX_USD for one request.
// It reads GitHub with gh and fetches the heads of the PRs; for --pay it makes a git worktree of each and removes it.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'

const MAX_USD = 5
const args = process.argv.slice(2)
const isPaid = args.includes('--pay')
const [outArg, ...numbers] = args.filter((arg) => arg !== '--pay')
if (outArg === undefined || numbers.length === 0 || !numbers.every((number) => /^\d+$/u.test(number))) {
  console.error('Usage: node 563-compare.mjs <out folder> <PR> [<PR>...] [--pay]')
  process.exit(2)
}
const root = resolve(import.meta.dirname, '..', '..', '..')
mkdirSync(outArg, { recursive: true })
const out = realpathSync(outArg)
const run = (command, ...rest) => execFileSync(command, rest, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })

const server = await createServer({
  root,
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, watch: null },
  plugins: [
    {
      name: 'no-electron',
      enforce: 'pre',
      resolveId: (id) => (id === 'electron' ? '\0electron' : null),
      load: (id) => (id === '\0electron' ? 'export const app = { isPackaged: false, getAppPath: () => "", on: () => undefined }' : null),
    },
  ],
})
const load = (path) => server.ssrLoadModule(`/src/main/stories/${path}`)
const { StoryBuilder } = await load('one-shot.ts')
const { maskStory } = await load('build-masking.ts')
const { cutMaterial } = await load('by-button.ts')
const { chosenFiles, diffFiles, FILES_MAX_CHARS, filesAt } = await load('masked-code.ts')
const { REQUEST_MAX_CHARS } = await load('request-masking.ts')
const { notRecorded } = await server.ssrLoadModule('/src/shared/stories/schema.ts')

/** One request to Claude Code without a transcript, settings or MCP servers of the person; the tools and the folder are the builder's. */
function claude(prompt, { cwd, readOnlyTools, readFolders, outputSchema }, costs) {
  const tools = readOnlyTools.join(',')
  const flags = ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(outputSchema), '--tools', tools, '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'project', '--max-budget-usd', String(MAX_USD)]
  const reading = tools === '' ? [] : ['--allowedTools', tools, '--add-dir', ...readFolders]
  const { status, stdout, stderr } = spawnSync('claude', [...flags, ...reading], { cwd, input: prompt, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (status !== 0) throw new Error(`claude ended with ${String(status)}: ${(stderr || stdout).slice(0, 500)}`)
  const result = JSON.parse(stdout)
  costs.push(result.total_cost_usd)
  return { text: '', structured: result.structured_output }
}

async function build(input, folder, isMasked, answer) {
  const requests = []
  const builder = new StoryBuilder({
    oneShot: () => async (prompt, opts) => {
      requests.push(prompt)
      return answer(prompt, opts)
    },
    capabilities: async () => ({ oneShotToolFree: true, unsupported: {} }),
    runDir: () => join(out, 'run'),
    mask: (request, check) => (isMasked ? maskStory(root, () => ({ level: 'secrets', mode: 'mask', ownWords: [] }), request, check) : Promise.resolve(null)),
  })
  const outcome = await builder.build({ storyId: 'compare', projectId: 'compare', folder, vendor: 'claude', input }, (line) => isPaid && console.log(`    ${line}`))
  return { requests, outcome }
}

/** The quotes of a story file: path and lines. */
const quotesOf = (text) => [...text.matchAll(/^Code: `([^`]+):(\d+)(?:-(\d+))?`/gmu)].map(([, path, from, to]) => ({ path, from: Number(from), to: Number(to ?? from) }))

try {
  for (const number of numbers) {
    const pr = JSON.parse(run('gh', 'pr', 'view', number, '--json', 'title,body,headRefOid,headRefName'))
    run('git', 'fetch', '-q', 'origin', `refs/pull/${number}/head`)
    const diff = run('gh', 'pr', 'diff', number)
    const head = pr.headRefOid
    const [epic, num] = pr.headRefName.split('/')
    const names = run('git', '-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', head, `.scratch/${epic}/issues/`, `.scratch/${epic}/stories/`).split('\n')
    const find = (kind) => names.find((name) => name.startsWith(`.scratch/${epic}/${kind}/${num}-`))
    const [ticket, story] = [find('issues'), find('stories')]
    const show = (path) => run('git', 'show', `${head}:${path}`)
    const input = {
      kind: 'pr',
      header: { title: pr.title, epic, ticket: Number(num), pr: Number(number), language: 'ru', commit: head },
      diff: cutMaterial(diff),
      prText: cutMaterial(`${pr.title}\n\n${pr.body}`.trim()),
      ticket: ticket === undefined ? null : { file: ticket.split('/').at(-1), text: cutMaterial(show(ticket)) },
      verdicts: [],
    }

    const changed = diffFiles(input.diff)
    const texts = await filesAt(root, head, changed.map(({ path }) => path))
    const taken = input.diff.length + input.prText.length + (input.ticket?.text.length ?? 0)
    const { files, left } = chosenFiles(changed.map(({ path }) => path), texts, { room: Math.min(FILES_MAX_CHARS, REQUEST_MAX_CHARS - taken) })
    const given = new Set(files.map(({ path }) => path))
    const sizes = []
    for (const isMasked of [false, true]) sizes.push((await build(input, root, isMasked, () => ({ text: '', structured: {} }))).requests[0]?.length ?? 0)
    const isCode = (path) => /\.(?:[cm]?[jt]sx?|css|sh|py|yml)$/u.test(path)
    console.log(`\nPR ${number} ${pr.title}`)
    console.log(`  request: ${sizes[0]} characters and the checkout to read / ${sizes[1]} characters and no tools`)
    console.log(`  changed text files: ${changed.length}, given whole: ${files.length} (${files.reduce((sum, { text }) => sum + text.length, 0)} characters), left out: ${left.length}`)
    for (const { path, why } of left) console.log(`    ${path} (${texts?.get(path)?.length ?? '-'}): ${why}`)
    if (story !== undefined) {
      const quotes = quotesOf(show(story))
      const where = ({ path, from, to }) => {
        const lines = changed.find((file) => file.path === path)?.lines
        const inDiff = lines !== undefined && Array.from({ length: to - from + 1 }, (_, at) => from + at).every((line) => lines.has(line))
        return given.has(path) ? 'file' : inDiff ? 'diff' : 'nowhere'
      }
      const count = (place) => quotes.filter((quote) => where(quote) === place).length
      console.log(`  quotes of its own story: ${quotes.length}; in a file given: ${count('file')}, only in the diff: ${count('diff')}, in neither: ${count('nowhere')}`)
      for (const quote of quotes) if (where(quote) === 'nowhere') console.log(`    ${quote.path}:${quote.from}-${quote.to}`)
    }
    // The modules of the repository that the changed code imports and the PR does not change: known by name only.
    const imported = new Set(files.filter(({ path }) => path.startsWith('src/') && isCode(path)).flatMap(({ path, text }) => [...text.matchAll(/from '(\.[^']+)'/gu)].map(([, to]) => join(path, '..', to))))
    const isChanged = (module) => changed.some(({ path }) => path.replace(/\.[^.]+$/u, '') === module || path === module)
    console.log(`  modules the changed files of src/ import: ${imported.size}, not in the request: ${[...imported].filter((module) => !isChanged(module)).length}`)

    if (!isPaid) continue
    const checkout = join(out, `checkout-${number}`)
    run('git', 'worktree', 'add', '-q', '--detach', checkout, head)
    try {
      for (const isMasked of [false, true]) {
        const costs = []
        const { outcome } = await build(input, checkout, isMasked, (prompt, opts) => claude(prompt, opts, costs))
        const name = `${number}-${isMasked ? 'masked' : 'reads'}.json`
        writeFileSync(join(out, name), `${JSON.stringify(outcome, null, 2)}\n`)
        const text = JSON.stringify(outcome)
        console.log(`  ${isMasked ? 'Masking' : 'reads files'}: ${outcome.status}, ${outcome.story?.steps.length ?? 0} steps, "not recorded" ${text.split(notRecorded('ru')).length - 1}, requests ${costs.length}, USD ${costs.reduce((sum, cost) => sum + cost, 0).toFixed(2)} -> ${name}`)
      }
    } finally {
      run('git', 'worktree', 'remove', '--force', checkout)
    }
  }
} finally {
  await server.close()
}

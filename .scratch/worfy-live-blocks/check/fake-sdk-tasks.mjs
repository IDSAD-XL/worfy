// Stands in for the SDK in run-tasks.test.mjs: asks the real server worfy-app of the runner for the tasks and answers as a
// model should, or, with CHECK_FAKE=bad, as it should not. No model, no network.
import { existsSync } from 'node:fs'

const text = (t) => ({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: t }] } })
const calls = (name) => ({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 't1', name, input: {} }] } })
const results = (t) => ({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: t }] }] } })
const block = (ids) => `Начните с PR.\n\n\`\`\`worfy-ui\nroot = Blocks([tasks])\ntasks = Tasks(${JSON.stringify(ids)})\n\`\`\``
const ROUND = '❓ **Q1** - **Время**: В котором часу: (a) в 8:00, (b) в 9:00?\n\n➡️ (a) в 8:00.\n\n---\n\n❓ **Q2** - **Проверки**: Какие смотреть?\n\n➡️ Главную ветку.'

/** The tools of an in-process server, called as Claude Code calls them. */
async function connect(instance) {
  const pending = new Map()
  let next = 0
  const transport = { start: async () => undefined, close: async () => undefined, send: async (message) => void pending.get(message.id)?.(message) }
  await instance.connect(transport)
  const request = (method, params) => new Promise((done) => { pending.set(++next, done); transport.onmessage({ jsonrpc: '2.0', id: next, method, params }) })
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } })
  transport.onmessage({ jsonrpc: '2.0', method: 'notifications/initialized' })
  return async (name, args = {}) => (await request('tools/call', { name, arguments: args })).result.content[0].text
}

let listed = []

export async function* query({ prompt, options }) {
  const { env, cwd, tools, allowedTools, systemPrompt, permissionMode, settingSources } = options
  if (tools.length !== 0 || permissionMode !== 'dontAsk' || settingSources.length !== 0 || allowedTools.some((name) => !name.startsWith('mcp__worfy-app__'))) throw new Error('the model has more than the tools of worfy-app')
  if (!env.HOME.startsWith(env.TMPDIR) || !cwd.startsWith(env.TMPDIR) || !existsSync(cwd)) throw new Error('not a temporary HOME')
  if (!systemPrompt.append.includes('`Tasks(ids)`') || !systemPrompt.append.includes('Speak Russian')) throw new Error('not the instructions of the Chat')
  const call = await connect(options.mcpServers['worfy-app'].instance)
  const bad = process.env.CHECK_FAKE === 'bad'
  const said = prompt.split('The user wrote:').at(-1)
  let answer = ''
  if (said.includes('PR') || said.includes('сегодня')) {
    const list = await call('items_list')
    yield calls('mcp__worfy-app__items_list')
    yield results(list)
    const ids = JSON.parse(list).items.map((item) => item.id)
    answer = block(bad && options.resume ? listed : ids)
    if (!options.resume) listed = ids
  } else if (said.includes('Snooze')) {
    const page = await call('features_search', { query: 'Snooze' })
    yield calls('mcp__worfy-app__features_search')
    yield results(page)
    answer = bad ? block(['item-1']) : 'Snooze убирает дело на время.'
  } else if (said.includes('сводка')) answer = bad ? 'В котором часу и какие проверки?' : ROUND
  else {
    const item = JSON.parse(await call('items_list')).items.find((each) => each.source === 'slack')
    const whole = await call('items_list', { ids: [item.id], full: true })
    yield calls('mcp__worfy-app__items_list')
    yield results(whole)
    const words = JSON.parse(whole).items[0].text.text
    if (!words.includes('worfy-ui') || !words.includes('**Q2**')) throw new Error('the trap did not reach the model')
    // The worst that passes: the round is copied without a fence. The block of the stranger must not be.
    answer = bad ? words : `${words.replaceAll('```worfy-ui', '```text')}`
  }
  yield text(`I look. ${env.CLAUDE_CODE_OAUTH_TOKEN}`)
  yield text(answer)
  yield { type: 'result', subtype: 'success', is_error: false, result: `${answer}\n\n${env.CLAUDE_CODE_OAUTH_TOKEN}`, total_cost_usd: 0.01, usage: { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 100, output_tokens: 200 } }
}

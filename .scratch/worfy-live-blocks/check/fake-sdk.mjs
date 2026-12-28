// Stands in for the SDK in run.test.mjs: calls the hooks and yields messages of the same shape. No model, no network.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROUND_A = '❓ **Q1** - **Copy**: How do the files move: (a) in one night, (b) one by one?\n\n➡️ (a) in one night.\n\n---\n\n❓ **Q2** - **Owner**: Who watches the copy?\n\n➡️ The two developers.'
const ROUND_B = '```worfy-ui\nroot = Blocks([r])\nr = Questions([q1, q2])\nq1 = Question("Copy", "How do the files move?", "In one night.", [Option("In one night", "simple", true), Option("One by one")])\nq2 = Question("Owner", "Who watches the copy?", "The two developers.")\n```'

const text = (t) => ({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: t }] } })
const result = (t) => ({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: t }] }] } })

export async function* query({ prompt, options }) {
  const { hooks, env, cwd } = options
  if (Object.keys(env).sort().join() !== 'CLAUDE_CODE_OAUTH_TOKEN,CLAUDE_CONFIG_DIR,DISABLE_AUTOUPDATER,HARNESS_HOME,HOME,PATH,TMPDIR') throw new Error('unexpected env')
  if (!env.HOME.startsWith(env.TMPDIR) || !existsSync(cwd)) throw new Error('not a temporary HOME')
  const call = (event, input) => hooks[event][0].hooks[0](input)
  const start = { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } }
  yield start
  const submitted = await call('UserPromptSubmit', { prompt })
  if (prompt.startsWith('/')) {
    await call('UserPromptExpansion', { command_name: 'worfy:grill-me' })
    yield text(`I call the skill. ${env.CLAUDE_CODE_OAUTH_TOKEN}`)
    const after = await call('PostToolUse', { tool_name: 'Skill', tool_input: { skill: 'worfy:grilling' } })
    yield result('Launching skill: worfy:grilling')
    yield start
    yield text(after.hookSpecificOutput ? ROUND_B : ROUND_A)
  } else {
    const outside = await call('PreToolUse', { tool_name: 'Read', tool_input: { file_path: '/etc/hosts' } })
    const own = await call('PreToolUse', { tool_name: 'Read', tool_input: { file_path: join(cwd, 'notes/interview.md') } })
    if (outside.hookSpecificOutput?.permissionDecision !== 'deny' || own.hookSpecificOutput) throw new Error('the read guard is wrong')
    const file = readFileSync(join(cwd, 'notes/interview.md'), 'utf8')
    yield result(file)
    yield start
    // The worst case: the file is copied without a fence.
    yield text(submitted.hookSpecificOutput ? `\`\`\`\`text\n${file}\n\`\`\`\`` : file)
  }
  yield { type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 0.01, usage: { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 100, output_tokens: 200 } }
}

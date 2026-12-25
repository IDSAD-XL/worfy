// The Harness is the Claude Code plugin `worfy` (ADR-0019); its source is harness/ (ticket
// worfy-harness/02). This test pins the manifest fields the ticket sets and keeps out of harness/
// the files of ~/.claude that are not the Harness: personal scripts, tests of personal profiles'
// code, agents and hooks of single projects, machine state.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { afterAll, describe, expect, it } from 'vitest'
import { isPersonalBin } from '../../src/main/harness/migrate/plan'
import { ASSISTANT_SESSION_KIND, SESSION_KIND_VARIABLE } from '../../src/main/vendors/claude/options'
import { removeTestTree } from '../remove'
import { claudeEnv, startMessagesApiStandIn } from '../../src/main/harness/contract/messages-api-stand-in'

const REPO = join(__dirname, '..', '..')
const HARNESS = join(REPO, 'harness')

interface Manifest {
  name?: unknown
  version?: unknown
  description?: unknown
  dependencies?: unknown
}

const readManifest = (): Manifest =>
  JSON.parse(readFileSync(join(HARNESS, '.claude-plugin', 'plugin.json'), 'utf8')) as Manifest

const listFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    // With `/` on every platform: the expectations and patterns below are written with it.
    return entry.isDirectory() ? listFiles(path) : [relative(HARNESS, path).split(sep).join('/')]
  })

describe('harness/.claude-plugin/plugin.json', () => {
  it('names the plugin worfy and describes it', () => {
    const manifest = readManifest()
    expect(manifest.name).toBe('worfy')
    expect(typeof manifest.description).toBe('string')
  })

  // worfy-skills 03: the skills of mattpocock-skills ship inside the plugin (worfy-skills 01), so
  // worfy no longer installs that plugin. The mechanism of ADR-0059 stays in the installer for a
  // future dependency; its tests take a fixture copy with one.
  it('declares no dependencies', () => {
    const deps = readManifest().dependencies
    expect(deps === undefined || (Array.isArray(deps) && deps.length === 0)).toBe(true)
  })

  it('has no version: the build writes it (ticket 04)', () => {
    expect(readManifest()).not.toHaveProperty('version')
  })
})

describe('harness/ holds only the Harness', () => {
  const files = existsSync(HARNESS) ? listFiles(HARNESS) : []

  it('has the imported files', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'hooks/rules/orchestrator.md',
        'hooks/rules/common.md',
        'hooks/rules/product.md',
        'hooks/rules/assistant.md',
        'agents/implementer.md',
        'skills/epic-wave/SKILL.md',
        'bin/profile',
        'hooks/gate.mjs',
        'hooks/gate-paths.mjs',
        'profiles/README.md',
      ]),
    )
  })

  // The ticket's list of what is not imported from ~/.claude. The personal scripts are told by
  // isPersonalBin, the owner's other projects by the SHA-256 of their names in lower case: the
  // repository is public, so neither list names them (epic worfy-scrub).
  const OTHER_PROJECTS = ['1b3c56eb295877d4cbd3df948dfc3140f44442792550f5e49fed6207963637d2', '95482ba25b7bf178dde12db3ff20f00e90fad0092f1811d39ca318f7071ac9d7']
  const project = (name: string | undefined): boolean => name !== undefined && OTHER_PROJECTS.includes(createHash('sha256').update(name.toLowerCase()).digest('hex'))
  const NOT_HARNESS: [string, (file: string) => boolean][] = [
    ['personal scripts', (file) => isPersonalBin(file.split('/').at(-1) ?? '')],
    ['tests of personal profiles’ code', (file) => project(/(^|\/)([^/]+)-tickets\.test\.sh$/.exec(file)?.[2]) || /(^|\/)production-check\.test\.sh$/.test(file)],
    ['agents and hooks of single projects', (file) => project(/(^|\/)([^/-]+)-[^/]*$/.exec(file)?.[2])],
    ['machine state', (file) => /(^|\/)(settings\.json|gate\/.*)$/.test(file) || [/(^|\/)profiles\/([^/]+)\/.*$/.exec(file)?.[2]].some((name) => name === 'worfy' || project(name))],
    ['synced skills', (file) => /^skills\/synced\//.test(file)],
    // Claude Code loads a CLAUDE.md under harness/ into sessions that edit harness/: the global
    // rules reach sessions through hooks/inject-rules.mjs and hooks/rules/*.md instead (ticket 05).
    ['CLAUDE.md', (file) => /(^|\/)CLAUDE\.md$/.test(file)],
  ]

  it.each(NOT_HARNESS)('has no %s', (_what, matches) => {
    expect(files.filter(matches)).toEqual([])
  })
})

// worfy-polish 176: Claude Code keeps a skill with `disable-model-invocation: true` in its SKILL.md
// out of the model's reach; Codex ignores that field and reads `policy: allow_implicit_invocation:
// false` of agents/openai.yaml next to the SKILL.md instead. Both hosts load the plugin, so the two
// fields go together: one without the other lets one host call a skill the other only runs by hand.
// No YAML library is a dependency, so the front matter and the policy are read with a regex.
describe('a manual-only skill is manual-only in Codex too', () => {
  const SKILLS = join(HARNESS, 'skills')
  const skills = readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(SKILLS, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
  const manualInClaude = (name: string): boolean => {
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?(?:\n|$)/.exec(readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8'))?.[1] ?? ''
    return /^disable-model-invocation:[ \t]*true[ \t]*\r?$/m.test(front)
  }
  const manualInCodex = (name: string): boolean => {
    const manifest = join(SKILLS, name, 'agents', 'openai.yaml')
    if (!existsSync(manifest)) return false
    return /^policy:[ \t]*\r?\n(?:[ \t]+.*\r?\n)*?[ \t]+allow_implicit_invocation:[ \t]*false[ \t]*\r?$/m.test(readFileSync(manifest, 'utf8'))
  }

  it('reads the skills', () => {
    expect(skills.length).toBeGreaterThan(30)
    expect(skills.filter(manualInClaude).length).toBeGreaterThan(10)
  })

  it('has agents/openai.yaml with allow_implicit_invocation: false exactly where SKILL.md has disable-model-invocation: true', () => {
    expect(skills.filter((name) => manualInClaude(name) !== manualInCodex(name))).toEqual([])
  })
})

// worfy-polish 178: Claude Code and Codex put the name and the description of every skill into the
// model's context, and the list has a limit: 8 000 characters when the model's window is not known.
// Past it descriptions are cut first, and Codex then drops skills. The skills of other plugins share
// the limit, so worfy's stay well under it. `<…>` in a description reads as an XML tag. A copied
// skill (THIRD_PARTY.md) changes its description only with an entry there and a new hash (worfy-polish 203).
describe('the descriptions of the skills fit the skill list of the hosts', () => {
  const LIMIT = 6000
  const SKILLS = join(HARNESS, 'skills')
  const skills = readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(SKILLS, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
  const section = /^## Copied skills\r?\n([\s\S]*?)^## /m.exec(readFileSync(join(SKILLS, 'THIRD_PARTY.md'), 'utf8'))?.[1] ?? ''
  const named = new Set([...section.matchAll(/`([a-z-]+)`/g)].map((match) => match[1] ?? ''))
  const own = skills.filter((name) => !named.has(name))
  const frontMatter = (name: string): string =>
    /^---\r?\n([\s\S]*?)\r?\n---\r?(?:\n|$)/.exec(readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8'))?.[1] ?? ''

  // A value on one line is the only form read: YAML folds a longer one, ends an unquoted one at ` #`
  // and refuses `: ` in it, so the hosts would see another text than the one counted here.
  const readDescription = (front: string): { value: string; problem: string | null } => {
    const lines = front.split(/\r?\n/)
    const at = lines.findIndex((line) => /^description:/.test(line))
    if (at < 0) return { value: '', problem: 'no description' }
    const raw = (lines[at] ?? '').slice('description:'.length).trim()
    const after = lines[at + 1]
    const quoted = /^"((?:[^"\\]|\\(?:["\\/ abefnrtv0NLP_]|x[\dA-Fa-f]{2}|u[\dA-Fa-f]{4}|U[\dA-Fa-f]{8}))*)"$/.exec(raw) ?? /^'((?:[^']|'')*)'$/.exec(raw)
    const value = quoted?.[1] ?? raw
    if (value === '') return { value, problem: 'the description is empty' }
    if (/^[>|]/.test(raw)) return { value, problem: 'a block scalar: write the description on one line' }
    if (after !== undefined && !/^[A-Za-z][\w-]*:/.test(after)) return { value, problem: 'the line after the description is not the next field: write the description on one line' }
    if (quoted) return { value, problem: null }
    if (/^["']/.test(raw)) return { value, problem: 'the quote does not close at the end of the line, or a backslash is no YAML escape' }
    if (/\s#/.test(raw)) return { value, problem: 'YAML ends an unquoted value at " #": quote the description' }
    if (/:(?:\s|$)/.test(raw)) return { value, problem: 'YAML takes ": " in an unquoted value for a field: quote the description' }
    return { value, problem: null }
  }
  const description = (name: string): string => readDescription(frontMatter(name)).value
  // A description with a problem is red on its own; its text is not read further.
  const readable = own.filter((name) => readDescription(frontMatter(name)).problem === null)

  const overLimit = (lengths: [name: string, length: number][]): string => {
    const total = lengths.reduce((sum, [, length]) => sum + length, 0)
    const longest = [...lengths].sort((a, b) => b[1] - a[1]).map(([name, length]) => `${length} ${name}${named.has(name) ? ' (copied)' : ''}`)
    return `${total} characters of description, at most ${LIMIT}: shorten another description (a copied one only with an entry in THIRD_PARTY.md and a new hash in harness-third-party-skills.test.ts). The limit is the 8 000 characters of the hosts' skill list minus room for the skills of other plugins. Longest first:\n${longest.join('\n')}\n`
  }

  it.each([
    ['plain', 'description: Use on "Draft". Does it.\nargument-hint: x', 'Use on "Draft". Does it.'],
    ['the last field, CRLF', 'name: x\r\ndescription: Use on owner/repo#1 and a:b.\r', 'Use on owner/repo#1 and a:b.'],
    ['single quotes keep " #" and ": "', "description: 'Use on \"review #237\": it''s read.'", 'Use on "review #237": it\'\'s read.'],
    ['double quotes with escapes', 'description: "Use on \\"since X\\": a # b."', 'Use on \\"since X\\": a # b.'],
  ])('reads a one-line description: %s', (_what, front, value) => {
    expect(readDescription(front)).toEqual({ value, problem: null })
  })

  it.each([
    ['no field', 'name: x', /^no description$/],
    ['an empty value', 'description:\nname: x', /is empty/],
    ['an empty quoted value', "description: ''", /is empty/],
    ['folded', 'description: >-\n  Use on X.', /block scalar/],
    ['literal', 'description: |\n  Use on X.', /block scalar/],
    ['a continuation line', 'description: Use on X.\n  More of <owner>.', /one line/],
    ['an empty line, then the rest', 'description: Use on X.\n\n  More of <owner>.', /one line/],
    ['a comment line after it', 'description: Use on X.\n# more\nname: x', /one line/],
    ['a quoted value over two lines', "description: 'Use on X.\n  More.'", /one line/],
    [' # in an unquoted value', 'description: Use on ("review #237 — low"). Does it.', /" #"/],
    ['a tab before #', 'description: Use on X\t#237.', /" #"/],
    [': in an unquoted value', 'description: Use on: "Draft"', /": "/],
    [': at the end of an unquoted value', 'description: Use on X:', /": "/],
    ['text after the closing quote', "description: 'Use on X.' and Y", /does not close/],
    ['an apostrophe that ends the quote', "description: 'Use on worfy's Draft.'", /does not close/],
    ['no closing quote', 'description: "Use on X.', /does not close/],
    ['a backslash that is no YAML escape', 'description: "Use on \\d."', /no YAML escape/],
    ['a closing quote that is escaped', 'description: "Use on X.\\"', /does not close/],
  ])('refuses a description the hosts read otherwise: %s', (_what, front, problem) => {
    expect(readDescription(front).problem).toMatch(problem)
  })

  it('names every length, longest first, and what to do when the limit is passed', () => {
    const message = overLimit([['pr-fix', 100], ['retro', 2000], ['qmd', 5000]])
    expect(message).toContain('7100 characters of description, at most 6000: shorten another description (a copied one only with an entry in THIRD_PARTY.md')
    expect(message).toContain('8 000 characters')
    expect(message).toContain('\n5000 qmd\n2000 retro (copied)\n100 pr-fix\n')
  })

  it('has 20 copied skills and a one-line description in each skill', () => {
    expect(skills.length - own.length).toBe(20)
    expect(own.length).toBeGreaterThan(10)
    const problems = skills.flatMap((name) => readDescription(frontMatter(name)).problem?.replace(/^/, `${name}: `) ?? [])
    expect(problems).toEqual([])
  })

  it('has at most 6 000 characters of description in all skills together', () => {
    const lengths = skills.map((name): [string, number] => [name, description(name).length])
    expect(lengths.reduce((sum, [, length]) => sum + length, 0), overLimit(lengths)).toBeLessThanOrEqual(LIMIT)
  })

  it('has no angle bracket in the description of a skill of its own', () => {
    expect(readable.filter((name) => /[<>]/.test(description(name)))).toEqual([])
  })

  it('begins the description of a skill of its own with the trigger: "Use …"', () => {
    expect(readable.filter((name) => !/^Use /.test(description(name)))).toEqual([])
  })
})

// worfy-polish 463: an agent runs a shell block of a skill as one command, and bash on Windows cuts a command off after
// about 8 000 characters (cmd.exe takes 8 191): the end of the block is lost without a word. A longer block goes into a
// script file beside the SKILL.md, as record.cjs of owner-check.
describe('a shell block of a skill fits one command on Windows', () => {
  const LIMIT = 8000
  /** The shell blocks of the Markdown `text`, those in a list or a quote too: the line each begins at and its length. */
  const shellBlocks = (text: string): { line: number; length: number }[] =>
    [...text.replaceAll('\r\n', '\n').matchAll(/^[ \t>]*```(?:bash|sh|shell|zsh)\b[^\n]*\n([\s\S]*?)^[ \t>]*```/gm)].map((found) => ({
      line: found.input.slice(0, found.index).split('\n').length,
      length: (found[1] ?? '').length,
    }))
  const blocks = listFiles(join(HARNESS, 'skills'))
    .filter((file) => file.endsWith('.md'))
    .flatMap((file) => shellBlocks(readFileSync(join(HARNESS, file), 'utf8')).map((block) => ({ file, ...block })))

  it('finds the blocks, also those in a list', () => {
    expect(shellBlocks('a\n```bash\necho 1\n```\n\n- b:\n\n  ```bash\r\n  echo 2\r\n  ```\n```text\nx\n```\n')).toEqual([{ line: 2, length: 7 }, { line: 8, length: 9 }])
    expect(blocks.length).toBeGreaterThan(100)
  })

  it('has fewer than 8 000 characters in every block', () => {
    expect(blocks.filter((block) => block.length >= LIMIT)).toEqual([])
  })
})

// worfy-product-session ticket 10, the Epic spec's risk 1: the rule set of a Session is chosen by
// WORFY_SESSION_KIND, which worfy puts into the `env` of a Product Session (sessionOptions). That works only
// if the process of a SessionStart hook gets the environment the Agent SDK gave Claude Code. The real
// Claude Code (the Agent SDK's own binary) runs here against the local Messages API stand-in — no model,
// no key, a HOME and config folder of its own, nothing under the real ~/.claude — with one local plugin
// whose SessionStart hooks are the plugin's inject-rules.mjs for the parts orchestrator and product.
describe('the SessionStart hook of a Session gets the environment worfy gives the Session', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'worfy-session-kind-'))
  afterAll(() => removeTestTree(scratch))
  const slash = (path: string) => path.split(sep).join('/')
  const plugin = join(scratch, 'plugin')
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true })
  mkdirSync(join(plugin, 'hooks'))
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'session-kind-probe', description: 'SessionStart hooks of the session-kind test' }))
  // unscaled: 10 s is the hook timeout of the plugin's own hooks.json, a declaration, not a limit of this test
  const inject = (part: string) => ({ hooks: [{ type: 'command', command: `node "${slash(join(HARNESS, 'hooks', 'inject-rules.mjs'))}" ${part}`, timeout: 10 }] })
  writeFileSync(join(plugin, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [inject('orchestrator'), inject('product'), inject('assistant')] } }))

  /** The first lines of the rules each SessionStart hook printed, in no particular order: hooks of one event run in parallel. */
  async function sessionStartRules(kind: string | undefined): Promise<string[]> {
    // A tool no request offers: every answer of the stand-in is a short text.
    const standIn = await startMessagesApiStandIn({ id: 'toolu_none', name: 'NoSuchTool', input: {} })
    const home = mkdtempSync(join(scratch, 'home-'))
    const cwd = mkdtempSync(join(scratch, 'cwd-'))
    const stderr: string[] = []
    const messages: SDKMessage[] = []
    const env = { ...claudeEnv(standIn, home), HARNESS_HOME: join(home, 'harness'), ...(kind === undefined ? {} : { [SESSION_KIND_VARIABLE]: kind }) }
    const run = query({
      prompt: 'Hi.',
      options: { cwd, env, settingSources: [], plugins: [{ type: 'local', path: plugin }], model: 'claude-sonnet-4-5', stderr: (data) => stderr.push(data) },
    })
    try {
      for await (const message of run) {
        messages.push(message)
        if (message.type === 'result') break
      }
    } finally {
      run.close()
      await standIn.close()
    }
    const responses = messages.filter((m): m is Extract<SDKMessage, { subtype: 'hook_response' }> => m.type === 'system' && m.subtype === 'hook_response' && m.hook_event === 'SessionStart')
    expect(responses.map((r) => [r.outcome, r.exit_code]), `SessionStart hooks; stderr: ${stderr.join('')}`).toEqual([
      ['success', 0],
      ['success', 0],
      ['success', 0],
    ])
    return responses
      .filter((r) => r.stdout.trim() !== '')
      .map((r) => (JSON.parse(r.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext.split('\n')[0]!)
      .sort()
  }

  it('a Product Session (WORFY_SESSION_KIND=product): the hook sees the variable and gives the product rules, not the orchestrator rules', async () => {
    expect(await sessionStartRules('product')).toEqual(['# worfy Harness — product rules'])
  })

  it('a Session without the variable: the orchestrator rules, as before, and no product rules', async () => {
    expect(await sessionStartRules(undefined)).toEqual(['# worfy Harness — orchestrator rules'])
  })

  it('the Session of the Assistant (WORFY_SESSION_KIND=assistant, worfy-assistant ticket 10): the assistant rules alone', async () => {
    expect(await sessionStartRules(ASSISTANT_SESSION_KIND)).toEqual(['# worfy Harness — assistant rules'])
  })
})

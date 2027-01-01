// Matt Pocock's skills, upstream commit 558baad3 (main after 1.3.2), live inside the worfy plugin as a frozen copy (epic
// worfy-skills, tickets 01 and 02). The copy is byte for byte the upstream one except the cross-references
// that harness/skills/THIRD_PARTY.md lists: a skill calls another skill by its worfy: name, and tracker
// setup points to /worfy:connect-project and bin/TICKETS.md instead of /setup-matt-pocock-skills.
// The hashes below are of the files of that commit; the upstream copy
// itself is not in this repository, so the test pins them.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseWavePlan } from '../../src/shared/workflow/wave-plan'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'

const REPO = join(__dirname, '..', '..')
const HARNESS = join(REPO, 'harness')
const SKILLS = join(HARNESS, 'skills')

// sha256 of every file of the 20 copied skills at upstream commit 558baad3, by `<skill>/<file>`.
const UPSTREAM: Record<string, string> = {
  'code-review/SKILL.md': 'a3f74e069e9f8fc81fd11471dd16f4002f81bd7abb84c4879a4461b5f17bba81',
  'code-review/agents/openai.yaml': '8229ca854e11dc8e6aef2131ee03f31fb1561cf905fab9ccc325180cf3331352',
  'codebase-design/DEEPENING.md': 'f3dd099ce99289bd213914d8ee3e2429b78309c3957ca4583f7659551b1d53c1',
  'codebase-design/DESIGN-IT-TWICE.md': 'c222ab5a82e0405672eb9062d62496139a08828e45d07fc5f18e4952c10fac1a',
  'codebase-design/SKILL.md': '2c20617f87ec8af6a434859f381b2f061a69b530444e74eb39e78bb016a6d1e2',
  'codebase-design/agents/openai.yaml': 'edebc9e4fcfe102114012575eaa9600b9b5fd08c311664f389c36e7bc717740f',
  'diagnosing-bugs/SKILL.md': '849198df88cdb65fd0d97236604c1fca7ff2f22d2f705f9724a800d0266b118d',
  'diagnosing-bugs/agents/openai.yaml': '3e430dbe4334a87597488c060cb3dc3786bb00c9182877d6f5ec41f62490e90b',
  'diagnosing-bugs/scripts/hitl-loop.template.sh': '35103539fc36873eea36074769ad454f9379d6fc8b2dc0e26ce987fd3bfe5503',
  'domain-modeling/ADR-FORMAT.md': '76f8be226ec34c6dbc298f6cdecade75f012b30001ff13cf0ca3a620761656b4',
  'domain-modeling/GLOSSARY-FORMAT.md': '479bb4d9cae0ef5cca8fa23ffb5ed5b1b93b41490878315551ceb0c727146cb6',
  'domain-modeling/SKILL.md': '52fa37ac49e192742ebb8b58fae5cc32d06f6a634b02ea6ea546afbd704778a3',
  'domain-modeling/agents/openai.yaml': 'f6bf2aa996c6e6f53fdd0708e18a0d16a56aed8322cca59fedbe3c0d2c75f06b',
  'grill-with-docs/SKILL.md': '7de372c13488f1ee96cc11cd8907b56b6809cc93eef776eeddd37de6b6cbe3fe',
  'grill-with-docs/agents/openai.yaml': '94cd0ab161fb468a836349f5ed482ba58ce8e709a05c57ce533d739dbd35cca9',
  'improve-codebase-architecture/HTML-REPORT.md': '93f587c336652b10b7b9bcfebec5aa7b41f63230ef0f4ef38cc99e119a8e1a9c',
  'improve-codebase-architecture/SKILL.md': '8617e4fe3fcbf5d5bcdd21999165cf72573c25b61e545779c84acdd76c8309f2',
  'improve-codebase-architecture/agents/openai.yaml': 'c8cb20f68ebf0edb4e497bc11ae5fcaa196004e661cd189015b04f4109ced7f1',
  'prototype/LOGIC.md': 'f61c7d249e786a79ef289018901c348271e1798dd0b0bc5607b5c6f4d4a01ab9',
  'prototype/SKILL.md': '04a5df3294f0af9d45607555c356cb80853ae13c6e93cfa5eb7eb8f8e22aff7a',
  'prototype/UI.md': '723211e878acbc7b6ff09755263f3295cde724ba902ff0064da41eed51d45ad3',
  'prototype/agents/openai.yaml': '5af65e43ab41a350436697b81e27b7f848d36782043b73c322bb2c9fa9cc55dc',
  'research/SKILL.md': '1f629e18ab899412683bc6a1c4efb4339999e27c2fdac328f26ee10a8c031d33',
  'research/agents/openai.yaml': '9b4c470d63221c1f68f22df70b83e2f12401b317babe0d1b7b5f24a974474d0d',
  'retro/SKILL.md': '627dbb53d8d985bac9c0b13013e0f343ae975edd8ab0a213f6a18c649f2ff0e1',
  'retro/agents/openai.yaml': 'cb6fb9d7e6b4be5975f41f6def1dd00a1255bad5d9b02696b124c924a8b8745c',
  'tdd/SKILL.md': 'b180fc844c93498d5b159496f6b6a8c70c91fcf758119b3a1d3137d67c3c55de',
  'tdd/agents/openai.yaml': 'ea6f01cf1b8c06a4b0f5b649d74b1b8ce8685e72af1b38d70d877693e092af0b',
  'tdd/mocking.md': '3ceb807fdf4a47d6a93d4d9a891e5ba6d362a6247bd08adc451feebfc17361ef',
  'tdd/tests.md': '859f9e592c188fda4fc7277dd180e4ce9c7a2e13f6efe1f6f29eccc9d28c106a',
  'to-spec/SKILL.md': '43ad9cf318e5e7d3d1fa360253a37021796dc87a0c2e595ad262661a10f85088',
  'to-spec/agents/openai.yaml': '1c5b4d1e3d8e52287ef19cc2742fdbbfae1914ac75d33af3e4c8174f08cc55bb',
  'to-tickets/SKILL.md': 'd952e2e773ace0bf72e06356d37e375f06e7e89c6071668699b3f6dffb3543c1',
  'to-tickets/agents/openai.yaml': '21bc6215fffcd7614e9f772bb1760e87cc5fc7dcc707e7d282bc9414267a6090',
  'wayfinder/SKILL.md': 'b607096a028c2c22e51d332beca34f31ae03c51a52d2e4c6aed3a2e7561ac514',
  'wayfinder/agents/openai.yaml': '88bc81a11a6d52ac67aeaa76b8b619e387020d47c5133a4dd4927fd15c4ad073',
  'grill-me/SKILL.md': 'caaf8b8de1684f96e26b28f3c29189db5c89cce4b73e1c93d86164f66ef88637',
  'grill-me/agents/openai.yaml': 'c061e39c3e0f9d865fb1b97556d485704af2a8a58f4b8221a8917a5c2074a32b',
  'grilling/SKILL.md': 'f0596f6b01bf15857a2f237f1243cb70e38663d6bf44f13955c83fb0263ca5bb',
  'grilling/agents/openai.yaml': '1411d7df7d99b7e621a1ff8283c8133cc2464be63d064e52d8ce169c6800ee9b',
  'handoff/SKILL.md': 'b6976f8159ee2d55c4810f955bbf6e16183c80ffcaff6f9627c0d7b6fa96fb05',
  'handoff/agents/openai.yaml': '5c479fd562c691851690e8b18c8501045bef0943c10743d636b2fae26add1d28',
  'teach/LEARNING-RECORD-FORMAT.md': '30873a44cb8cb5475617b166b0c9dbdc0bdb146289c6f273d9b3338ed5bacddf',
  'teach/MISSION-FORMAT.md': '8cacbb3c0644d3ae0ea4965564797099401a6930a23f7cf462918576587f2418',
  'teach/RESOURCES-FORMAT.md': 'e9cacf34026e11a8d1c8f9de88abe5bcbf654f4ebdb25cae8c0de0d5f48f44ec',
  'teach/SKILL.md': 'daddaa2b6bfad40135e2b422be1b9a6e8b240552d39177264c56ead9b3284add',
  'teach/agents/openai.yaml': '5856f3ae8aec742f1499c640aecdd5f1d6af5fa210a7c6ec794de8263a6f733f',
  'to-questionnaire/SKILL.md': 'b5eb929842ee0e93d867c5e906d183d350f2f2d149eaeaa86967d94d8eda1d3b',
  'to-questionnaire/agents/openai.yaml': '9e8a06c38c8842eea8d4922cb9d1ead8e3ace647bab259b943c994a1b4742bc2',
  'wait-what/SKILL.md': 'd961bb37defd975c539427edb8f450cdbccdcdd552e213c1ece46676a7970905',
  'wait-what/agents/openai.yaml': 'b41faadf741d51e4ea184148b2d1854d93f947aaf754c7844f70a00f04194999',
  'writing-for-agents/SKILL-MECHANICS.md': 'c768e6307c7c10728c401c213f2c4ba71c542127eeb7ad2956aabd15a0fa0059',
  'writing-for-agents/SKILL.md': '551adca942227b44192edba88acd4e8db911f0121ce58ad16944ccf6a896a74a',
  'writing-for-agents/agents/openai.yaml': 'eacb24b2a618cfb81dacb0416f4fdd75ddf3a8060f8ddb99aae1b1e301907e4b',
}

// sha256 of the files with the edits THIRD_PARTY.md lists, as this repository ships them: an edit
// beyond the list changes the hash. A new edit updates THIRD_PARTY.md and this map together.
const EDITED: Record<string, string> = {
  'code-review/SKILL.md': '3bb9da89e5de826e942cbdd92f355d34a2d317209cb82c328888197a8d76e9e4',
  'codebase-design/SKILL.md': '05afb7358120cc2100ef0b27c81e3575a952ab4202c7fe64b6767235dc77a517',
  'diagnosing-bugs/SKILL.md': 'dc84b745e8c56853e541b880dcca5177cb2e194d9fdd807ad6dddcaf69238376',
  'domain-modeling/ADR-FORMAT.md': '944c92aa790e8fbdc9199640b170979abb8a34ba8d0fe18c2a01a63bce140ca0',
  'domain-modeling/SKILL.md': '0707c5b2d69c65703064a1e4470561872cca5984b0630dc7324fc4baf7d11e30',
  'grill-with-docs/SKILL.md': '55287c9fd1f0b72bdb01657d4c25db66911c8e171c90bb42c86d3063d8e01be3',
  'improve-codebase-architecture/HTML-REPORT.md': 'f064b8d66039045ca997fbfbee89332866d1e3e6cce3c0e1de733680c3e241df',
  'improve-codebase-architecture/SKILL.md': '0e3edac6e78be7225ee373a549bc575f9e4e42aa487bc7919ee76d01bd0897c2',
  'research/SKILL.md': 'b4ae42fdaf200f9c470625729b01ed7c7300fd84919e4017486c8546b992c592',
  'retro/SKILL.md': 'bf6082dd6aa084e8a69fd69f0f3c218ad15b18b41aa264c8912722b7be1f8768',
  'tdd/SKILL.md': 'e142b0a2ff0224beccc9692bae10a51c4c3311c25bb9c0ac477eb2d69442625a',
  'to-spec/SKILL.md': 'e686d765f5b94b31fce095e002963d2545fd3dd2776e5859dbae8e15158d2e87',
  'to-tickets/SKILL.md': '8f82e2a196ee6b1d93e73343935094483b90ce98c4846cc3efad97a36db90a42',
  'wayfinder/SKILL.md': 'e285edb671c4e8fca9e4056f23e1d1036863c3f470ef346df1f7a249da6be725',
  'grill-me/SKILL.md': '310e9e01d9b18a9bbe949de4d9c238402919c570342de771f2e221af6221d6df',
  'grilling/SKILL.md': '9623c10735c9681d6a41ecce2640b11d00e7b1c3feaa30e4e39f2fceb5bd568b',
  'teach/SKILL.md': '8ebd9d3eafe7a3984d01d99fd1b1590393be98e24999779bc1c07fba58ac906b',
}

// sha256 of LICENSE at the root of that commit.
const UPSTREAM_LICENSE = '0e7ac423bf2c6e223b7c5b156f8cf72da49d748e56a1641402c31f22ad07dbb5'

// `disable-model-invocation` of each copied skill upstream: true = only the user starts it.
const MANUAL_ONLY: Record<string, boolean> = {
  'code-review': false,
  'codebase-design': false,
  'diagnosing-bugs': false,
  'domain-modeling': false,
  'grill-with-docs': true,
  'improve-codebase-architecture': true,
  prototype: false,
  research: false,
  retro: true,
  tdd: false,
  'to-spec': true,
  'to-tickets': true,
  wayfinder: true,
  'grill-me': true,
  grilling: false,
  handoff: true,
  teach: true,
  'to-questionnaire': true,
  'wait-what': true,
  'writing-for-agents': false,
}
const COPIED = Object.keys(MANUAL_ONLY)

// The upstream skills that worfy did not take (THIRD_PARTY.md, "Not copied"): a reference to one of
// them by its bare name is as wrong as one to a copied skill.
const NOT_TAKEN = [
  'ask-matt',
  'setup-matt-pocock-skills',
  'pr',
  'wizard',
  'triage',
  'implement',
  'implement-spec',
  'git-guardrails-claude-code',
  'migrate-to-shoehorn',
  'scaffold-exercises',
  'ea',
  'claude-handoff',
  'loop-me',
  'perfect-docs',
  'setup-ts-deep-modules',
  'software-factory',
  'writing-beats',
  'writing-fragments',
  'writing-shape',
]

// The one file of harness/ that may name the upstream plugin: THIRD_PARTY.md names it on purpose.
const MAY_NAME_UPSTREAM = new Set(['skills/THIRD_PARTY.md'])

const listFiles = (dir: string, base: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? listFiles(path, base) : [relative(base, path).split(sep).join('/')]
  })

const sha256 = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')

const skillDirs = (): string[] =>
  readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)

const frontmatter = (text: string): Record<string, string> => {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? ''
  return Object.fromEntries(
    block
      .split('\n')
      .map((line) => /^([a-z-]+):\s*(.*)$/.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => [match[1], match[2]]),
  )
}

// `skills/<skill>/<file>` paths in backticks of the section "## Reference edits" of THIRD_PARTY.md.
const editedFiles = (): string[] => {
  const text = readFileSync(join(SKILLS, 'THIRD_PARTY.md'), 'utf8')
  const section = text.split(/^## Reference edits$/m)[1]?.split(/^## /m)[0] ?? ''
  return [...new Set([...section.matchAll(/`skills\/([a-z-]+\/[A-Za-z0-9._/-]+)`/g)].map((match) => match[1] ?? ''))]
}

const markdownOfSkills = (): { file: string; lines: string[] }[] =>
  listFiles(SKILLS, SKILLS)
    .filter((file) => file.endsWith('.md'))
    .map((file) => ({ file, lines: readFileSync(join(SKILLS, file), 'utf8').split('\n') }))

describe('the copy of mattpocock-skills in harness/skills', () => {
  it.each(COPIED)('has %s with the files of the upstream commit', (skill) => {
    const dir = join(SKILLS, skill)
    expect(existsSync(dir)).toBe(true)
    const expected = Object.keys(UPSTREAM)
      .filter((file) => file.startsWith(`${skill}/`))
      .sort()
    expect(
      listFiles(dir, SKILLS)
        .filter((file) => file.startsWith(`${skill}/`))
        .sort(),
    ).toEqual(expected)
  })

  it('keeps every file byte for byte, except the reference edits THIRD_PARTY.md lists', () => {
    const edited = new Set(editedFiles())
    const changed = Object.entries(UPSTREAM)
      .filter(([file]) => !edited.has(file))
      .filter(([file, hash]) => existsSync(join(SKILLS, file)) && sha256(join(SKILLS, file)) !== hash)
      .map(([file]) => file)
    expect(changed).toEqual([])
  })

  it('lists in THIRD_PARTY.md only files of the copy that really differ from upstream', () => {
    const edited = editedFiles()
    expect(edited.length).toBeGreaterThan(0)
    expect([...edited].sort()).toEqual(Object.keys(EDITED).sort())
    for (const file of edited) {
      expect(UPSTREAM, file).toHaveProperty([file])
      expect(sha256(join(SKILLS, file)), file).not.toBe(UPSTREAM[file])
      expect(sha256(join(SKILLS, file)), file).toBe(EDITED[file])
    }
  })

  it.each(COPIED)('keeps the frontmatter of %s: name is the folder, disable-model-invocation as upstream', (skill) => {
    const meta = frontmatter(readFileSync(join(SKILLS, skill, 'SKILL.md'), 'utf8'))
    expect(meta.name).toBe(skill)
    expect(meta['disable-model-invocation'] === 'true').toBe(MANUAL_ONLY[skill])
  })

  it('ships the upstream MIT LICENSE unchanged and the attribution file', () => {
    expect(sha256(join(SKILLS, 'LICENSE.mattpocock-skills'))).toBe(UPSTREAM_LICENSE)
    const attribution = readFileSync(join(SKILLS, 'THIRD_PARTY.md'), 'utf8')
    for (const fact of ['github.com/mattpocock/skills', '1.3.2', '558baad362af1352fb24c7998d758ba15ed8d581', 'MIT', 'Matt Pocock']) {
      expect(attribution).toContain(fact)
    }
    for (const skill of COPIED) expect(attribution).toContain(`\`${skill}\``)
  })
})

describe('references between skills in harness/skills', () => {
  const known = new Set([...skillDirs(), ...COPIED, ...NOT_TAKEN])

  it('calls the Skill tool only with worfy:<skill> of a skill the plugin has', () => {
    const dirs = new Set(skillDirs())
    const wrong = markdownOfSkills().flatMap(({ file, lines }) =>
      lines.flatMap((line, i) =>
        line.includes('Skill tool')
          ? // A name in quotes, or in backticks right after the words (`retro`: "Call the Skill tool with `name`").
            [...line.matchAll(/"([a-z][a-z0-9:-]*)"|Skill tool with `([a-z][a-z0-9:-]*)`/g)]
              .map((match) => match[1] ?? match[2] ?? '')
              .filter((name) => !(name.startsWith('worfy:') && dirs.has(name.slice('worfy:'.length))))
              .map((name) => `${file}:${i + 1} "${name}"`)
          : [],
      ),
    )
    expect(wrong).toEqual([])
  })

  it('names a skill as a slash command only with the worfy: prefix', () => {
    const wrong = markdownOfSkills().flatMap(({ file, lines }) =>
      lines.flatMap((line, i) =>
        [...line.matchAll(/`\/([a-z][a-z0-9-]*)`|`([a-z][a-z0-9-]*)` skill/g)]
          .map((match) => match[1] ?? match[2] ?? '')
          .filter((name) => known.has(name))
          .map((name) => `${file}:${i + 1} ${name}`),
      ),
    )
    expect(wrong).toEqual([])
  })

  // The name of the licence file is the one exception: it says whose licence it is.
  it('leaves no mattpocock-skills, setup-matt-pocock-skills or ask-matt in harness/', () => {
    const found = listFiles(HARNESS, HARNESS)
      .filter((file) => !MAY_NAME_UPSTREAM.has(file))
      .filter((file) =>
        /mattpocock-skills|setup-matt-pocock-skills|ask-matt/.test(
          readFileSync(join(HARNESS, file), 'utf8').replaceAll('LICENSE.mattpocock-skills', ''),
        ),
      )
    expect(found).toEqual([])
  })
})

describe('the copied planning skills write tickets in the language of bin/TICKETS.md', () => {
  const tickets = readFileSync(join(HARNESS, 'bin', 'TICKETS.md'), 'utf8')

  it('TICKETS.md has the section "Wayfinding operations" the skills point to', () => {
    expect(tickets).toMatch(/^## Wayfinding operations$/m)
  })

  it('every file that quotes "Wayfinding operations" says it is the section of bin/TICKETS.md', () => {
    const quoting = listFiles(HARNESS, HARNESS)
      .filter((file) => file !== 'bin/TICKETS.md' && file !== 'skills/THIRD_PARTY.md')
      .filter((file) => readFileSync(join(HARNESS, file), 'utf8').includes('Wayfinding operations'))
    expect(quoting.length).toBeGreaterThan(0)
    expect(quoting.filter((file) => !readFileSync(join(HARNESS, file), 'utf8').includes('bin/TICKETS.md'))).toEqual([])
  })

  // worfy tickets carry no labels (TICKETS.md, "Wayfinding operations"): a copied skill neither applies
  // a triage label nor promises a vocabulary of them. A line that says "never" names one only to forbid it.
  it('no copied skill tells the agent to apply a triage label or promises a triage label vocabulary', () => {
    const wrong = markdownOfSkills()
      .filter(({ file }) => COPIED.includes(file.split('/')[0] ?? ''))
      .flatMap(({ file, lines }) =>
      lines
        .map((line, i) => ({ line, at: `${file}:${i + 1}` }))
        .filter(({ line }) => /triage label vocabulary|ready-for-agent|needs-triage/.test(line) && !/\bnever\b/.test(line))
        .map(({ at }) => at),
    )
    expect(wrong).toEqual([])
  })

  it('the local ticket template of to-tickets has a header epic-status reads: Type task, Status open, parsed Blocked by', () => {
    const skill = readFileSync(join(SKILLS, 'to-tickets', 'SKILL.md'), 'utf8')
    const template = /<local-ticket-template>\n([\s\S]*?)<\/local-ticket-template>/.exec(skill)?.[1] ?? ''
    expect(template).toMatch(/^Type: task$/m)
    const root = mkdtempSync(join(tmpdir(), 'worfy-to-tickets-'))
    try {
      mkdirSync(join(root, '.scratch', 'demo', 'issues'), { recursive: true })
      writeFileSync(join(root, '.scratch', 'demo', 'issues', '01-demo.md'), template.replaceAll('<NN>', '01').replaceAll('<Ticket title>', 'Demo'))
      const child = spawnSync(scriptNode(), [join(HARNESS, 'bin', 'epic-status'), '--json', '--root', join(root, '.scratch'), 'demo'], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      })
      expect(child.status, `${child.stdout}${child.stderr}`).toBe(0)
      const status = JSON.parse(child.stdout) as { tickets: unknown[] }
      expect(status.tickets).toEqual([expect.objectContaining({ num: 1, state: 'open', statusError: null, blockedParsed: true })])
    } finally {
      removeTestTree(root)
    }
  })

  it('THIRD_PARTY.md lists as copied exactly the skills of the copy', () => {
    const text = readFileSync(join(SKILLS, 'THIRD_PARTY.md'), 'utf8')
    const section = text.split(/^## Copied skills$/m)[1]?.split(/^## /m)[0] ?? ''
    const names = [...section.matchAll(/`([a-z0-9-]+)`/g)].map((match) => match[1])
    expect([...new Set(names)].sort()).toEqual([...COPIED].sort())
  })
})

// Upstream deletes an ADR whose decision changed; a worfy project keeps it and adds a new one or an amendment.
it('domain-modeling does not tell the agent to delete an ADR', () => {
  expect(readFileSync(join(SKILLS, 'domain-modeling', 'ADR-FORMAT.md'), 'utf8')).not.toMatch(/delete (the old|any) ADR/)
})

// Audit findings 99 and 98: two reference edits that make a copied skill write where worfy reads.
describe('the copied skills write where worfy reads', () => {
  // Finding 99: domain-modeling created GLOSSARY.md at the root, while a worfy project names its glossary in the
  // profile (docs.context). bin/TICKETS.md, "Wayfinding operations", maps the word, but domain-modeling never
  // pointed there.
  it('domain-modeling takes the glossary and the ADR folder from the profile, not a GLOSSARY.md at the root', () => {
    const text = readFileSync(join(SKILLS, 'domain-modeling', 'SKILL.md'), 'utf8')
    const structure = text.split(/^## File structure$/m)[1]?.split(/^## /m)[0] ?? ''
    expect(structure).toContain('"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field docs.context.path')
    expect(structure).toContain('docs.adr_dir')
    expect(structure).toContain('`${CLAUDE_PLUGIN_ROOT}/bin/TICKETS.md`, section "Wayfinding operations"')
  })

  // Finding 98: Evidence attaches only to the items under the done section (tickets.done_section, `## Done when`
  // without one); the local ticket template of to-tickets put its criteria under no heading, so none was found.
  it('to-tickets puts the criteria of a local ticket under the done section, where Evidence finds them', () => {
    const evidence = createRequire(join(REPO, 'package.json'))('./harness/lib/evidence.cjs') as {
      parseDoneSection: (
        markdown: string,
        headings?: { doneSection?: string },
      ) => { text: string; manual: boolean; needs: { platform: string; copy: string | null } | null; errors: string[] }[]
    }
    const text = readFileSync(join(SKILLS, 'to-tickets', 'SKILL.md'), 'utf8')
    const template = /<local-ticket-template>\n([\s\S]*?)<\/local-ticket-template>/.exec(text)?.[1] ?? ''
    // The third item is a manual one, written for the owner as one step with its needs: line (worfy-acceptance 08).
    expect(evidence.parseDoneSection(template).map(({ text, manual, needs, errors }) => ({ text, manual, needs, errors }))).toEqual([
      { text: 'Acceptance criterion 1', manual: false, needs: null, errors: [] },
      { text: 'Acceptance criterion 2', manual: false, needs: null, errors: [] },
      {
        text: '(manual) Do: <what the owner does> → Expect: <what the owner should see>',
        manual: true,
        needs: { platform: 'mac', copy: 'stable' },
        errors: [],
      },
    ])
    expect(text.replaceAll(/\s+/g, ' ')).toContain('its `## Done when` heading is the heading `tickets.done_section` of the profile')
  })

  // worfy-polish 209: the Waves table of to-spec is the plan the app's command "wave N of epic X" reads.
  it("the Waves table of the to-spec template is read by the app's wave plan parser", () => {
    const text = readFileSync(join(SKILLS, 'to-spec', 'SKILL.md'), 'utf8')
    const template = /<spec-template>\n([\s\S]*?)<\/spec-template>/.exec(text)?.[1] ?? ''
    expect(parseWavePlan(template)).toEqual(
      new Map([
        [1, [1, 2]],
        [2, [3]],
      ]),
    )
  })
})

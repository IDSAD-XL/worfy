// The cleaning of the texts of a Report (src/main/insights/clean.ts, worfy-insights ticket 02): what belongs to the person
// is in neither the text nor the key, whatever form it is written in; what worfy says of itself stays. The people are
// invented (test/insights-people.ts). The Russian texts are input: names and titles of a Russian-speaking person.
import { describe, expect, it } from 'vitest'
import { SLACK_CONNECTOR } from '../../src/main/assistant/sources/slack'
import { Cleaner, withoutConnectorNames, type PrivateNames } from '../../src/main/insights/clean'
import { mcpToolName } from '../../src/main/vendors/claude/connector-check'
import { keyWords } from '../../src/shared/insights/fingerprint'
import { TEXT_MAX, type OutboxReport } from '../../src/shared/insights/schema'
import { linesOf, LINUX, MAC, secretsOf, USERS, WINDOWS, WINDOWS_USERS } from '../insights-people'
import { ms } from '../time-scale'

const NOBODY: PrivateNames = { folders: [], names: { project: [], branch: [], user: [], machine: [] }, ownWords: [] }
const APP = '/Applications/worfy.app/Contents/Resources/app.asar'
const named = (names: Partial<PrivateNames['names']>, folders: string[] = []): PrivateNames => ({ folders, names: { ...NOBODY.names, ...names }, ownWords: [] })
const clean = (text: string, names: PrivateNames = NOBODY, app = APP): string => new Cleaner(names, app).clean(text).text

describe('nothing of the person is left', () => {
  it.each([
    ['macOS', MAC],
    ['Windows', WINDOWS],
    ['Linux', LINUX],
  ])('in the lines worfy writes on %s', (_system, person) => {
    const cleaner = new Cleaner(person.names, person.app)
    for (const line of linesOf(person)) {
      const { text, key } = cleaner.clean(line)
      for (const secret of secretsOf(person)) {
        expect(text.toLowerCase(), line).not.toContain(secret.toLowerCase())
        expect(key.toLowerCase(), line).not.toContain(secret.toLowerCase())
      }
    }
  })

  const shop = named({ project: ['Velvet Lantern', 'Velvet Lantern-0a1b2c3d'], branch: ['fix/lantern_price', 'lantern_price'], user: ['annika', 'Jo'] }, [`${USERS}/annika`, `${USERS}/annika/Client Work/Velvet Lantern`, `${WINDOWS_USERS}\\Annika Storm`, 'D:\\Work of Art'])

  it.each([
    // The name in other spellings.
    ['the case of the letters', 'the VELVET LANTERN is gone', /velvet|lantern/i],
    ['dashes', 'velvet-lantern is gone', /velvet|lantern/i],
    ['underscores', 'velvet_lantern_backup is gone', /velvet|lantern/i],
    ['one word', 'VelvetLantern is gone', /velvet|lantern/i],
    ['the escapes of a URL', 'Velvet%20Lantern is gone', /velvet|lantern/i],
    ['the escapes of a shell', 'cannot read ./Velvet\\ Lantern/a', /velvet|lantern/i],
    ['a colour code of a terminal in it', 'Velvet \u001b[1mLan\u001b[0mtern is gone', /velvet|lan|tern/i],
    ['an invisible character in it', 'Vel\u200bvet Lan\u00adtern is gone', /vel|vet|lan|tern/i],
    ['the part of a branch without its folder', 'lantern-price does not merge', /lantern|price/i],
    ['the id of a Project', 'Velvet Lantern-0a1b2c3d: no layout', /velvet|lantern|0a1b2c3d/i],
    ['the id of a Project that left the list', 'old-client-0a1b2c3d: no layout', /old|client|0a1b2c3d/i],
    ['the id of such a Project with a dot in it', 'Old.Client-0a1b2c3d: no layout', /old|client/i],
    ['a name of two letters, as a word', 'stopped by Jo.', /jo/i],
    // Paths.
    ['a home folder of macOS', 'ENOENT /Users/someone/x.txt', /someone|x\.txt/],
    ['a home folder of Linux', 'ENOENT /home/someone/x.txt', /someone|x\.txt/],
    ['a home folder of Windows', 'ENOENT C:\\Users\\Someone\\x.txt', /someone|x\.txt/i],
    ['a home folder of Windows with slashes', 'ENOENT c:/Users/Someone/x.txt', /someone|x\.txt/i],
    ['a path of Windows in JSON', JSON.stringify({ cwd: `${WINDOWS_USERS}\\Annika Storm\\Tax 2026\\a.txt` }), /annika|storm|tax|2026/i],
    ['a network path', 'busy: \\\\nas\\Someone Files\\x.txt', /nas|someone|files/i],
    ['a path from the home folder', 'cannot read ~/Tax Papers/x.txt', /tax|papers/i],
    ['a path with spaces, no quotes and words behind it', '/Volumes/Big Secret Client/repo could not be read', /big|secret|client|repo/i],
    ['a path that ends with spaces in it', '/Volumes/Big Secret Client: EACCES', /big|secret|client/i],
    ['a path in quotes that is cut', "open '/Volumes/Big Secret Cli", /big|secret|cli/i],
    ['two paths', 'moved /a/first secret to /b/second secret', /first|second|secret/],
    ['a relative path', 'cannot parse .scratch/big-deal/issues/01-fire-bob.md', /big|deal|fire|bob/],
    ['an owner and a repository', 'gh: no access to bigcorp/secretrepo', /bigcorp|secretrepo/],
    ['the folder of the transcripts', 'watching -Users-annika-Client-Work-Velvet-Lantern', /annika|client|velvet/i],
    ['the src folder of a Project', 'cannot read /srv/bigcorp/src/main/payments.ts:12', /bigcorp|payments/],
    ['a file of a person', 'cannot read severance-plan.docx', /severance/],
    ['a folder with a word of worfy in its name', 'cannot read /Volumes/Work of Fine Art/repo', /work|fine|art|repo/i],
    ['a folder of the person with such a word, at the end', 'busy: D:\\Work of Art', /work|art/i],
    ['the same, escaped in JSON', 'busy: D:\\\\Work of Art', /work|art/i],
    ['a path escaped as in a URL', '%2FUsers%2Fsomeone%2FTax%20Papers failed', /someone|tax|papers/i],
    // Addresses.
    ['a URL with a query', 'GET https://shop.example.com/orders?customer=someone&id=7#top failed', /shop|orders|someone/],
    ['a URL with brackets and marks in it', 'GET https://shop.example.com/find?q=(Fire),Bob;Monday failed', /shop|fire|bob|monday/i],
    ['a URL of a file', 'cannot load file:///Users/someone/My%20Tax/a.html', /someone|tax/i],
    ['a socket address', 'ws://someone:pw@10.1.2.3:80/x closed', /someone|pw|10\.1/],
    ['a host', 'getaddrinfo ENOTFOUND intranet.bigcorp.com', /intranet|bigcorp/],
    ['a host in a sentence', 'the server intranet.bigcorp.com is slow', /intranet|bigcorp/],
    ['a host of one word', 'ssh: connect to host nasty port 22', /nasty/],
    ['a host of one word that is not found', 'getaddrinfo EAI_AGAIN nasty', /nasty/],
    ['someone by a handle', 'the review of @bob-smith is late', /bob|smith/],
    ['the key of an issue', 'BIGCO-142 was refused', /bigco/i],
    ['an email', 'mail to some.body+x@example.org', /some|body|example/],
    ['an email that is cut', 'mail to someone@bigco', /someone|bigco/],
    ['an address of git', 'cloning git@git.bigcorp.example.com:team/repo.git', /bigcorp|team|repo/],
    ['an IPv4 address', 'refused 100.64.0.7', /100\.64/],
    ['an IPv6 address', 'refused fd7a:115c:a1e0:ab12:4843:cd96:6263:1', /fd7a|6263/],
    ['the name of a Linked machine', '[link] Machine abc (Grandmas iMac) went away', /grandma|imac/i],
    // Texts of people.
    ['a title in quotes', 'the title "Fire Bob on Monday" was refused', /fire|bob|monday/i],
    ['a title in single quotes', "the title 'Fire Bob' was refused", /fire|bob/i],
    ['a title in curly quotes', 'the title \u201cFire Bob\u201d was refused', /fire|bob/i],
    ['a title in inline code', 'the title `Fire Bob` was refused', /fire|bob/i],
    ['a quote nobody closes', 'the title "Fire Bob on Mon', /fire|bob|mon/i],
    ['a curly quote nobody closes', 'the title \u201cFire Bob on Mon', /fire|bob|mon/i],
    ['a quote over two lines', 'the prompt "Fire Bob\non Monday" was refused', /fire|bob|monday/i],
    ['a single quote over two lines', "the prompt 'Fire Bob\nand don't tell Carol' was refused", /fire|bob|carol/i],
    ['a quote with escaped quotes in it', 'the command "echo \\"Fire Bob\\" to Carol" ended', /fire|bob|carol/i],
    ['a quote with an escaped quote that is cut', 'the command "echo \\"Fire Bob\\" to Carol', /fire|bob|carol/i],
    ['escaped quotes with no quote around them', '{\\"title\\":\\"Fire Bob\\"}', /fire|bob/i],
    ['a URL in escaped quotes', '"go \\"https://shop.example.com\\" Fire Bob"', /fire|bob|shop/i],
    ['a possessive in curly quotes', 'the title \u2018Bob\u2019s plan\u2019 was refused', /bob|plan/i],
    ['quotes of other languages', '\u201eFire Bob\u201c \u201aFire Bob\u2018 \u00abFire Bob\u00bb \u300cFire Bob\u300d', /fire|bob/i],
    ['Russian text', 'не найден файл Отчёт для Ивана', /\p{Script=Cyrillic}/u],
    ['Russian text with Latin words in it', 'the Ticket Договор с Bigcorp до мая Final could not be read', /\p{Script=Cyrillic}|bigcorp|final/iu],
    ['a Russian name with a Latin word before it', 'by Smith Петров', /smith|\p{Script=Cyrillic}/iu],
    ['a file of a person with spaces in its name', 'cannot read Tamsin offer.docx', /tamsin|offer/i],
    ['a name with a diacritic', 'by Zoë Müller', /zo|m.ller/i],
  ])('%s', (_what, text, left) => {
    expect(clean(text, shop)).not.toMatch(left)
  })

  it('hides a name inside a longer word, but for the key, which is only hashed', () => {
    const { text, key } = new Cleaner(shop, APP).clean('myvelvetlanternshop is gone')
    expect(text).toBe('my<project>shop is gone')
    expect(key).toBe('myvelvetlanternshop is gone')
  })

  it('hides a name written in the other form of Unicode', () => {
    const name = 'Каталог Йоги'
    expect(clean(`${name.normalize('NFD')} gone`, named({ project: [name] }))).toBe('<project> gone')
    expect(clean(`${encodeURIComponent('Йоги')} gone`, named({ project: ['Йоги'.normalize('NFD')] }))).toBe('<project> gone')
  })

  it('has one tag for a value, whatever a Project is called', () => {
    const names = named({ project: ['secret', 'Email'] })
    expect(clean('Bearer abc of a@example.org', names)).toBe('Bearer <secret> of <email>')
  })

  it('replaces the longer name before the shorter one, in one pass', () => {
    expect(clean('lantern-shop and lantern', named({ project: ['lantern'], branch: ['lantern-shop'] }))).toBe('<branch> and <project>')
    // A tag of the first name is no text for the second.
    expect(clean('acme one', named({ project: ['acme'], branch: ['project'] }))).toBe('<project> one')
  })
})

// The lines the review of the pull request found a name of the person left in.
describe('a line worfy writes', () => {
  const root = `${USERS}/annika/Client Work/Voigt Holding`
  const holding: PrivateNames = {
    folders: [`${USERS}/annika`, root],
    names: { project: ['Voigt Holding', 'Voigt Holding-0a1b2c3d'], branch: ['voigt-payroll-export'], user: ['annika'], machine: ['Attic Tower', '192.0.2.7'] },
    ownWords: ['Voigt'],
  }
  it.each([
    ['of a Project whose id has a space', holding, 'the Layout of Voigt Holding-0a1b2c3d had unsaved changes', 'the Layout of <project> had unsaved changes'],
    ['of such a Project nobody knows any more', NOBODY, 'the Layout of Voigt Holding-0a1b2c3d had unsaved changes', '<project> had unsaved changes'],
    ['of such a Project behind a colon', NOBODY, 'could not be read: Voigt of Ann-0a1b2c3d is gone', 'could not be read: <project> is gone'],
    ['with a bracket in a path of a Project', holding, `${root}/docs/Contracts (Tamsin Bakery): changes are not seen`, '<path>: changes are not seen'],
    ['with a comma and words of worfy in a path', holding, `could not read ${root}/docs/Offer, copy of the plan for Tamsin.txt`, 'could not read <path>'],
    ['of a folder and what became of it', holding, `${root} could not be watched`, '<path> could not be watched'],
    ['of a branch with an own word in it', holding, 'voigt-payroll-export does not merge', '<branch> does not merge'],
    ['of an own word', holding, 'Voigt is no field', '<word> is no field'],
    ['of a Machine whose address is set', holding, 'the address of Machine 3b24 (Attic Tower) is being set by hand to 192.0.2.7:7001', 'the address of Machine 3b24 (<machine>) is being set by hand to <machine>:<n>'],
    ['of a Machine whose connection is closed', holding, 'Machine 3b24 (Attic Tower): the connection at 192.0.2.7:7001 is closed', 'Machine 3b24 (<machine>): the connection at <machine>:<n> is closed'],
    ['of a Machine that is no longer linked', NOBODY, 'Machine 3b24 (Attic (old) Tower) went away', 'Machine 3b24 (<machine>) went away'],
    ['of a Machine that refuses', holding, 'Linked machines cannot work with the Projects of Attic Tower: access is off', 'Linked machines cannot work with the Projects of <machine>: access is off'],
    ['of the topic of a Product Session', NOBODY, 'could not read the Product Session topic tamsin-bakery Error: EIO', 'could not read the Product Session topic <file> Error: EIO'],
    ['of a Card', NOBODY, 'could not read Card tamsin-offer of the Canvas', 'could not read Card <id> of the Canvas'],
    ['of a host of another country', NOBODY, 'the connection to till.bakery.ch failed', 'the connection to <host> failed'],
    ['of a host ssh could not reach', NOBODY, 'connect to till.bakery.se port 22: Connection refused', 'connect to <host> port 22: Connection refused'],
    ['of a host that closed', NOBODY, 'Connection closed by till.bakery.se', 'Connection closed by <host>'],
    ['of a program that is not there', NOBODY, 'spawn /opt/tamsin tools/git ENOENT', 'spawn <path> ENOENT'],
    ['of a program that may not run', NOBODY, 'spawn /opt/tamsin tools/git EACCES', 'spawn <path> EACCES'],
  ])('%s', (_what, names, text, cleaned) => expect(clean(text, names).replace(/:7001/, ':<n>')).toBe(cleaned))
})

// The person names a connector in claude.ai, after the company as a rule (worfy-polish ticket 586). The lines are those of
// the checks of the sources (src/main/assistant/sources, src/main/vendors/claude/connector-check.ts).
describe('the name of a claude.ai connector', () => {
  const ACME = 'claude.ai Acme Jira'
  const lines = (name: string): readonly string[] => [
    `the jira check: its connector ${name} is needs-auth: connect it in claude.ai \u2192 Settings \u2192 Connectors`,
    `the jira check: Claude Code did not start ${name}`,
    `the jira check: the call gave no answer (${name} is pending)`,
    `the call was refused before the model: the context holds ${mcpToolName(name, 'createIssue')}, which is not a read tool of ${name}`,
    `the call was refused before the model: the tools of ${name} take 9120 tokens, over 9000`,
    `the call was refused before the model: Claude Code gave no address for ${name}`,
    `${name} has no address Claude Code can allow it by`,
    `${name} has no read tool the recipe names`,
    `Claude Code did not list its connector ${name}: check the network`,
    `the jira check: ${name}: the call did not end in its time; claude.ai Tamsin Bakery: its connector gives no Jira site`,
  ]
  const knowing = (...connectors: string[]): PrivateNames => ({ ...named({ project: ['Acme'] }), connectors })
  const NOTHING_LEFT = /acme|voigt|tamsin|payroll|2026|\p{Script=Cyrillic}/iu

  it.each([
    ['of Jira', ACME, '<jira>'],
    ['of Atlassian', 'claude.ai Atlassian of Voigt', '<jira>'],
    ['of Slack', SLACK_CONNECTOR, '<slack>'],
    ['of another service', 'claude.ai Voigt Payroll', '<other>'],
    ['with brackets and a verb in it', 'claude.ai Voigt (Tamsin, 2026) has Payroll', '<other>'],
    ['with a colon in it', 'claude.ai Jira: Voigt Payroll', '<jira>'],
    ['with a line break in it', 'claude.ai Voigt\nPayroll', '<other>'],
    ['with the code of an error in it', 'claude.ai Voigt ENOENT Payroll', '<other>'],
    ['with a semicolon in it', 'claude.ai Voigt; Payroll', '<other>'],
    ['in another script', 'claude.ai \u041f\u0435\u043a\u0430\u0440\u043d\u044f Jira', '<jira>'],
    ['in quotes', 'claude.ai "Voigt" Jira', '<jira>'],
  ])('is its kind in the Report, whether worfy knows the name or not: %s', (_what, name, kind) => {
    const words = lines(ACME).map((line) => clean(line).replaceAll('<jira>', kind))
    for (const known of [[], [name]]) {
      const cleaner = new Cleaner(knowing(...known), APP)
      for (const [at, line] of lines(name).entries()) {
        const { text, key } = cleaner.clean(line)
        for (const cleaned of [text, key]) {
          expect(cleaned, line).not.toMatch(NOTHING_LEFT)
          expect(cleaned, line).toContain(kind)
        }
        expect(text, line).toBe(words[at])
      }
    }
  })

  // Only the name itself tells where such a one ends.
  it.each([
    ['words worfy writes behind one', 'claude.ai Voigt is failed Payroll', '<other>'],
    ['the reason of a failed check', 'claude.ai Voigt: check the network of Payroll', '<other>'],
    ['another name that is known', 'claude.ai Voigt Jira of Tamsin', '<jira>'],
    ['a quote that nothing closes', 'claude.ai Voigt " Payroll', '<other>'],
  ])('that worfy knows may hold %s', (_what, name, kind) => {
    const cleaner = new Cleaner(knowing('claude.ai Voigt', 'claude.ai Voigt Jira', name), APP)
    for (const [at, line] of lines(name).entries()) {
      const { text, key } = cleaner.clean(line)
      expect(`${text}\n${key}`, line).not.toMatch(NOTHING_LEFT)
      expect(text, line).toBe(clean(lines(ACME)[at]!).replaceAll('<jira>', kind))
    }
  })

  it('that begins with a known one, but is another, goes whole', () => {
    // The person called it otherwise in claude.ai since, or Claude Code has not listed it yet.
    for (const name of ['claude.ai Jira of Voigt', 'claude.ai Jira: Voigt', 'claude.ai Jira, Voigt', 'claude.ai Jira-Voigt']) {
      expect(clean(`Claude Code did not start ${name}`, knowing('claude.ai Jira'))).toBe('Claude Code did not start claude.ai <jira>')
      expect(clean(`its connector ${name} is failed`, knowing('claude.ai Jira'))).toBe('its connector claude.ai <jira> is failed')
    }
  })

  it('without a word of worfy behind it goes up to the end of the text', () => {
    expect(clean('Claude Code did not start claude.ai Voigt: Payroll\nof 2026 ENOENT: Tamsin')).toBe('Claude Code did not start claude.ai <other>')
    expect(clean('claude.ai Voigt; claude.ai Slack, claude.ai Payroll')).toBe('claude.ai <other>; claude.ai <slack>, claude.ai <other>')
  })

  it('takes no longer than the text is long, however many there are', () => {
    const cleaner = new Cleaner(knowing(...Array.from({ length: 20 }, (_each, at) => `claude.ai Voigt ${at}`)), APP)
    const took = (text: string): number => {
      const start = performance.now()
      cleaner.clean(text)
      return performance.now() - start
    }
    // 6.5 s with a look at the whole rest of the text behind each.
    expect(took('claude.ai Foo '.repeat(8_000))).toBeLessThan(ms(1_500))
    expect(took(`claude.ai Foo${' ;'.repeat(28_000)}x`)).toBeLessThan(ms(1_500))
  })

  it('leaves the words of worfy around it', () => {
    expect(lines(ACME).map((line) => clean(line))).toEqual([
      'the jira check: its connector claude.ai <jira> is needs-auth: connect it in claude.ai \u2192 Settings \u2192 Connectors',
      'the jira check: Claude Code did not start claude.ai <jira>',
      'the jira check: the call gave no answer (claude.ai <jira> is pending)',
      'the call was refused before the model: the context holds mcp__claude_ai_<jira>__createIssue, which is not a read tool of claude.ai <jira>',
      'the call was refused before the model: the tools of claude.ai <jira> take 9120 tokens, over 9000',
      'the call was refused before the model: Claude Code gave no address for claude.ai <jira>',
      'claude.ai <jira> has no address Claude Code can allow it by',
      'claude.ai <jira> has no read tool the recipe names',
      'Claude Code did not list its connector claude.ai <jira>: check the network',
      'the jira check: claude.ai <jira>: the call did not end in its time; claude.ai <other>: its connector gives no Jira site',
    ])
    // What worfy says of claude.ai itself names no connector.
    for (const line of ['Claude Code listed no claude.ai connector for it: check the network, or connect it in claude.ai \u2192 Settings \u2192 Connectors', 'listing the claude.ai connectors failed (timeout)']) expect(clean(line)).toBe(line)
  })

  it('gives one fingerprint whatever the person called it', () => {
    const keys = (name: string): string[] => lines(name).map((line) => keyWords(new Cleaner(NOBODY, APP).clean(line).key))
    expect(keys('claude.ai Voigt Holding Jira of May')).toEqual(keys(ACME))
    expect(keys('claude.ai \u041f\u0435\u043a\u0430\u0440\u043d\u044f Jira')).toEqual(keys(ACME))
  })

  it('goes from a Report that waits with the old text, and only from its texts', () => {
    const report: OutboxReport = {
      v: 1,
      id: '6d0f7c1e-0000-4000-8000-000000000001',
      day: '2026-12-28',
      app: { build: 700, version: '0.4.0', platform: 'darwin', osMajor: 25, arch: 'arm64', vendors: ['claude'] },
      errors: [
        {
          fingerprint: '0123456789abcdef',
          rules: 1,
          kind: 'log',
          label: 'assistant',
          template: 'the tools of claude.ai Acme Jira take <n> tokens, over <n>',
          functions: [],
          count: 3,
          firstBuild: 700,
          lastBuild: 700,
          // One of an earlier worfy that knew the Project named as the company.
          examples: ['its connector claude.ai <project> Jira is needs-auth: connect it', `${'x'.repeat(TEXT_MAX - 12)} claude.ai A`],
          context: ['the context holds mcp__claude_ai_Acme_Jira__createIssue, which', 'claude.ai Slack is pending'],
        },
      ],
      unlabelled: 0,
      usage: {},
      code: { added: { code: 0, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 0, tickets: 0 },
    }
    const cleaned = withoutConnectorNames(report, [])
    expect(cleaned).toEqual({
      ...report,
      errors: [
        {
          ...report.errors[0]!,
          template: 'the tools of claude.ai <jira> take <n> tokens, over <n>',
          examples: ['its connector claude.ai <jira> is needs-auth: connect it', `${'x'.repeat(TEXT_MAX - 12)} claude.ai <other>`.slice(0, TEXT_MAX)],
          context: ['the context holds mcp__claude_ai_<jira>__createIssue, which', 'claude.ai <slack> is pending'],
        },
      ],
    })
    // Cleaned already, it stays as it is; a group without lines of the log gets none.
    expect(withoutConnectorNames(cleaned, ['claude.ai Acme Jira'])).toEqual(cleaned)
    const group = { ...report.errors[0]! }
    delete group.context
    expect(withoutConnectorNames({ ...report, errors: [group] }, []).errors[0]).not.toHaveProperty('context')

    // A name with a mark of an end in it goes whole, as from the log.
    for (const name of ['claude.ai Jira: Voigt', 'claude.ai Jira ENOENT\nVoigt']) {
      const waits = { ...group, template: `its connector ${name} is failed`, examples: [`Claude Code did not start ${name}`] }
      expect(withoutConnectorNames({ ...report, errors: [waits] }, []).errors[0]).toMatchObject({ template: 'its connector claude.ai <jira> is failed', examples: ['Claude Code did not start claude.ai <jira>'] })
    }
    const said = { ...group, template: 'its connector claude.ai Voigt is failed Payroll is failed', examples: [] }
    expect(withoutConnectorNames({ ...report, errors: [said] }, ['claude.ai Voigt is failed Payroll']).errors[0]).toMatchObject({ template: 'its connector claude.ai <other> is failed' })
  })
})

describe('secrets', () => {
  // Invented, each in two parts.
  const secrets = {
    'a token of GitHub': ['ghp_', 'Zk3tQ9wLm2Xv7Rb5Yc8Nd1Hf6Js4Pg0TaEuW'].join(''),
    'a fine-grained token of GitHub': ['github_pat_', '11ABCDEFG0aBcDeFgHiJkL_mNoPqRsTuVwXyZ012345'].join(''),
    'a key of Anthropic': ['sk-ant-', 'api03-Uw8Kd2Lp6Qz1Xn5Vb9Mc3Rt7Yh4Gj0Se'].join(''),
    'a key of AWS': ['AKIA', 'Q7W3E9R5T1Y8U2I6'].join(''),
    'a token of Slack': ['xoxb-', '914820375516-Hq7Wn3Zt9Lk5'].join(''),
    'a JWT': ['eyJ', 'hbGciOiJIUzI1NiJ9.eyJzdWIiOiI0MiJ9.dBjftJeZ4CVPmB92K27uhbUJU1p1r'].join(''),
    'a key of Google': ['AIza', 'SyB3x9Kq7Lm2Wn5Rt8Yv1Zc4Df6Gh0Jk2Pq'].join(''),
  }

  it.each(Object.entries(secrets))('hides %s wherever its text was cut', (_what, secret) => {
    for (const before of ['refused: ', 'x=', '(', '"']) {
      // `github` alone is no key yet.
      for (let length = secret.startsWith('github') ? 12 : 6; length <= secret.length; length += 1) {
        const left = clean(`[update] ${before}${secret.slice(0, length)}`)
        expect(left, `cut at ${length}`).not.toContain(secret.slice(0, 6))
        // Nor any piece of it.
        for (let from = 4; from + 5 <= length; from += 1) expect(left, `cut at ${length}`).not.toContain(secret.slice(from, from + 5))
      }
    }
  })

  it.each([
    ['a password cut to a word', 'DB_PASSWORD=sunsh', 'sunsh'],
    ['a password behind an option', 'mysqldump --password sunshine now', 'sunshine'],
    ['a word for a password', 'password=hunt', 'hunt'],
    ['a password in JSON', '{"password":"sun"', 'sun"'],
    ['a token behind Bearer', 'Authorization: Bearer abc', 'abc'],
    ['a credential behind Basic', 'sent Basic YWJj', 'YWJj'],
  ])('%s', (_what, text, secret) => expect(clean(text)).not.toContain(secret))

  it('hides a private key that is cut, over its lines, and the lines of one without its head', () => {
    const body = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7', 'x1Yb3Kq9Lm5Wn2Rt8Yv4Zc6Df0Gh1Jk7Pq3Xs5Vb9Nd2Hf8Js6Pg'].join('\n')
    const key = `${['-----BEGIN', 'PRIVATE KEY-----'].join(' ')}\n${body}`
    for (const text of [key, body, key.slice(0, 70)]) expect(clean(`[agent] refused\n${text}`)).not.toMatch(/MII|x1Yb/)
    // Its last line is short.
    expect(clean(`[agent] refused\n${key}\nAbCd==`)).not.toContain('AbCd')
  })

  it('hides a certificate, its short last line too', () => {
    expect(clean(`refused ${['-----BEGIN', 'CERTIFICATE-----'].join(' ')}\nMIIBszCCAVmgAwIBAgIU\nAbCd==`)).toBe('refused <secret>')
  })

  it('knows the code behind an error is no secret', () => {
    expect(clean('could not read the token: EACCES')).toBe('could not read the token: EACCES')
  })
})

describe('what worfy says of itself stays', () => {
  it.each([
    'the build number 3522 failed after 3 tries, exit code 1',
    "it doesn't fit, the users' data stays",
    'getaddrinfo ENOTFOUND api.github.com',
    "TypeError: Cannot read properties of undefined (reading 'shape')",
    'main was busy for 45.2 s at 10:30',
    '[project-panel] settings.json could not be read',
    'the Job is a major one',
    'sent as UTF-8 at 2026-12-28T10:00:00.000Z',
    'step 3/7 of model/list failed',
  ])('%s', (text) => expect(clean(text, named({ project: ['worfy'], branch: ['main', 'master'], user: ['Jo'] }))).toBe(text))

  it('the places in its own code, without the folder it lies in, on each system', () => {
    const stack = (code: string): string => `at Autopilot.write (${code}:12:3)`
    expect(clean(stack(`${MAC.app}/out/main/index.js`), MAC.names, MAC.app)).toBe(stack('out/main/index.js'))
    expect(clean(stack(`file://${MAC.app}/src/main/a.ts`), MAC.names, MAC.app)).toBe(stack('src/main/a.ts'))
    expect(clean(stack(`${WINDOWS.app}\\out\\main\\index.js`), WINDOWS.names, WINDOWS.app)).toBe(stack('out/main/index.js'))
    expect(clean(stack(`file:///${encodeURI(WINDOWS.app.replaceAll('\\', '/'))}/out/main/index.js`), WINDOWS.names, WINDOWS.app)).toBe(stack('out/main/index.js'))
  })

  it('what stands behind a URL or a quote with an end', () => {
    expect(clean('GET https://shop.example.com/a?b=c failed')).toBe('GET <url> failed')
    expect(clean("the title 'Fire Bob' doesn't fit")).toBe("the title '<text>' doesn't fit")
  })

  it('a path in quotes is one path, whatever words are in it', () => {
    expect(clean("ENOENT: no such file or directory, open '/Volumes/Work of Art'")).toBe("ENOENT: no such file or directory, open '<text>'")
  })

  it('but no path that only looks like one', () => {
    for (const path of ['/srv/other.app/out/main/index.js', `${APP}/out/../../../../bigcorp/a.js`, 'src/main/bigcorp.ts']) {
      expect(clean(`(${path}:12:3)`)).toBe('(<path>')
      expect(clean(`    at run (${path}:12:3)`)).toBe('    at <path>')
    }
  })
})

describe('the key of the fingerprint', () => {
  it('is without a name only where it is a word: «ann» is in «cannot» on every computer', () => {
    const ann = named({ user: ['ann'] })
    const { text, key } = new Cleaner(ann, APP).clean('ann cannot plan')
    expect(text).toBe('<user> c<user>ot plan')
    expect(key).toBe('<user> cannot plan')
  })

  it('keeps words of worfy that a name is made of, unless they stand as the name does', () => {
    const cleaner = new Cleaner(named({ project: ['session store'] }), APP)
    expect(cleaner.clean('the session-store is gone')).toEqual({ text: 'the <project> is gone', key: 'the session-store is gone' })
    expect(cleaner.clean('the session store is gone').key).toBe('the <project> is gone')
  })
})

it('is linear: 20,000 equal characters take no time', () => {
  // Beyond what a record holds (8,000): a quadratic pattern takes minutes here.
  const names = named({ project: ['aaaaaaaa b'], branch: ['x'.repeat(20)] }, [`${USERS}/annika`])
  for (const char of ['a', '1', '/', '\\', '"', "'", '-', '.', ' ', ':', '@', '%', '<', '(', 'ж', '=', '‹', '\n', 'a.', 'a-', 'a/', '\\"', '"\\"', '@a', 'A-1 ', '%2F', 'a ', 'A ', 'ж ', '/a ', 'a:', '-----BEGIN ']) {
    const text = char.repeat(Math.floor(20_000 / char.length))
    const start = performance.now()
    clean(text, names)
    const took = performance.now() - start
    expect(took, JSON.stringify(char)).toBeLessThan(ms(1_000))
  }
})

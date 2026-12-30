// Starts a second worfy over made-up data for one `app` recipe of the trial (worfy-guided-acceptance ticket 01).
//
//   node start-copy.mjs <recipe> --app <copy of worfy-stable.app>   prepares the data and starts the copy
//   node start-copy.mjs <recipe> --prepare                          prepares the data only and prints the folder
//
// The copy must lie at another path than the Stable copy: there the Update is off (src/main/update/stable-copy.ts).
// Its environment is written from nothing, name by name: no token and no CLAUDE* of the caller reaches it. It reads and
// writes only the new temporary folder, which stays after the copy quits; the script prints its path.
import { execFileSync, spawn } from 'node:child_process'
import console from 'node:console'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { DATA, PROJECT } from './data.mjs'

const REPOSITORY = join(import.meta.dirname, '..', '..', '..', '..')
const SYSTEM_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'

function stop(reason) {
  console.error(`start-copy: ${reason}`)
  process.exit(1)
}

/** The program of the copy; refuses the Stable copy itself and anything inside it. */
function programOf(app) {
  // A whole path: the copy starts in the folder of its data, not here.
  const program = resolve(app ?? '', 'Contents', 'MacOS', 'worfy')
  if (app === undefined || !existsSync(program)) stop('--app names no copy of worfy: there is no Contents/MacOS/worfy in it')
  const stable = join(homedir(), 'Applications', 'worfy-stable.app')
  if (existsSync(stable) && realpathSync(program).startsWith(`${realpathSync(stable)}/`)) stop('--app is the Stable copy: copy the folder first')
  return program
}

/** The files of the recipe in a new temporary folder. */
function prepare(name) {
  const make = DATA[name]
  if (make === undefined) stop(`the recipe names data nobody makes: ${name}`)
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-check-')))
  const at = (...parts) => join(root, ...parts)
  for (const dir of [at('data', PROJECT), at('claude-home', 'sessions'), at('codex-home'), at('shell'), at('Sample project')]) mkdirSync(dir, { recursive: true })
  const cwd = at('Sample project')
  writeFileSync(join(cwd, 'README.md'), '# Sample project\n\nMade-up files for a check.\n')
  const { nodes, openOn } = make({ claudeHome: at('claude-home'), cwd }, Date.now())
  writeFileSync(at('data', PROJECT, 'layout.json'), JSON.stringify({ nodes, viewport: { x: 20, y: 40, zoom: 0.8 } }))
  writeFileSync(at('data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'Sample project', path: cwd }], activeId: PROJECT }))
  const git = (...args) => execFileSync('/usr/bin/git', ['-C', cwd, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore', env: { PATH: SYSTEM_PATH, HOME: root } })
  git('init', '-b', 'main')
  git('add', '.')
  git('commit', '-m', 'Sample files')
  // The login shell of the e2e tests: it reads no rc file, so nothing of the person's shell reaches the copy.
  symlinkSync(join(REPOSITORY, 'test', 'fixtures', 'e2e-shell', 'sh'), at('shell', 'sh'))
  writeFileSync(at('shell', 'sh.path'), SYSTEM_PATH)
  return { root, openOn }
}

/** The whole environment of the copy, as test/e2e/launch-env.ts sets it for a test, with no Codex and no `gh`. */
function environment(root, openOn) {
  const { username } = userInfo()
  return {
    HOME: homedir(), USER: username, LOGNAME: username, TMPDIR: tmpdir(), LANG: 'en_US.UTF-8',
    PATH: SYSTEM_PATH,
    SHELL: join(root, 'shell', 'sh'),
    WORFY_DATA_DIR: join(root, 'data'),
    WORFY_CLAUDE_HOME: join(root, 'claude-home'),
    CODEX_HOME: join(root, 'codex-home'),
    WORFY_AGENT: 'fake',
    WORFY_AGENT_SCRIPTS: join(REPOSITORY, 'test', 'fixtures', 'agent-scripts'),
    WORFY_CODEX: 'absent',
    WORFY_GH: join(root, 'no-gh'),
    WORFY_TAILSCALE: join(root, 'no-tailscale'),
    WORFY_LINK_HOST: '127.0.0.1',
    WORFY_LINK_BONJOUR: '0',
    WORFY_FIRST_RUN_AUTO: '0',
    WORFY_GETTING_STARTED_AUTO: '0',
    WORFY_ASSISTANT_OFFER_AUTO: '0',
    WORFY_OPEN_ON: openOn,
  }
}

const [name, ...rest] = process.argv.slice(2)
const file = join(import.meta.dirname, '..', 'recipes', `${name}.json`)
if (name === undefined || !existsSync(file)) stop('name a recipe of trial/recipes without .json')
const recipe = JSON.parse(readFileSync(file, 'utf8'))
if (recipe.place !== 'app') stop(`${name} is not a check in the app`)
const only = rest.includes('--prepare')
const program = only ? null : programOf(rest[rest.indexOf('--app') + 1])
const { root, openOn } = prepare(recipe.data)
console.log(`data: ${root}`)
if (program !== null) {
  const child = spawn(program, [], { env: environment(root, openOn), cwd: root, stdio: ['ignore', 'inherit', 'inherit'] })
  child.on('error', (error) => stop(error.message))
  child.on('exit', (code, signal) => console.log(`the copy ended: ${signal ?? code}`))
  console.log(`pid: ${child.pid}`)
}

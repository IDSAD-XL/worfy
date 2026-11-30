// A stand-in for the container command (docker) of scripts/eval-pilot.mjs in
// test/contract/eval-pilot.test.ts. The test names it in EVAL_PILOT_CONTAINER as
// [node, this file, <state folder>]; the runner appends the docker arguments.
//
// `run -d` keeps the container as <state>/containers/<name>.json: its name, image, limits, the bind
// mounts and the environment, `-e NAME` taken from this process's own environment as docker does (a
// name it does not have is left out) and `-e NAME=VALUE` as written. `exec` runs a command "inside":
// the container's environment over the image's (PATH, and SystemRoot on Windows), the working folder
// mapped to the host through the mounts; `claude` is the claude stub next to this file, started with
// this process's Node, every other command is started as it is. `rm -f` forgets the container. Each
// call appends one JSON line to <state>/container.jsonl: the command, its arguments, the names of the
// variables this process got, and for `run` the container.
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const [state, command, ...args] = process.argv.slice(2)
const containers = join(state, 'containers')
// <state>/config.json may set noStart (`run` fails with exit 125, as docker does without its daemon) and
// noClaude (`exec … claude` fails with exit 127, an image without claude).
const config = existsSync(join(state, 'config.json')) ? JSON.parse(readFileSync(join(state, 'config.json'), 'utf8')) : {}
const log = (entry) => appendFileSync(join(state, 'container.jsonl'), `${JSON.stringify({ command, args, cliEnv: Object.keys(process.env).sort(), ...entry })}\n`)

/** The value of the option at `args[i]` and the index after it. */
const take = (i) => [args[i + 1], i + 2]

if (command === 'run') {
  if (config.noStart) {
    log({})
    process.stderr.write('container stub: cannot connect to the daemon\n')
    process.exit(125)
  }
  const container = { name: '', image: '', cpus: null, memory: null, env: {}, mounts: [], workdir: '/', entrypoint: null, command: [] }
  let i = 0
  while (i < args.length) {
    const arg = args[i]
    let value
    if (arg === '-d' || arg === '--rm') i++
    else if (arg === '--name') [container.name, i] = take(i)
    else if (arg === '--cpus') [container.cpus, i] = take(i)
    else if (arg === '--memory') [container.memory, i] = take(i)
    else if (arg === '-w') [container.workdir, i] = take(i)
    else if (arg === '--entrypoint') [container.entrypoint, i] = take(i)
    else if (arg === '-e') {
      ;[value, i] = take(i)
      const at = value.indexOf('=')
      if (at !== -1) container.env[value.slice(0, at)] = value.slice(at + 1)
      else if (process.env[value] !== undefined) container.env[value] = process.env[value]
    } else if (arg === '--mount') {
      ;[value, i] = take(i)
      const fields = Object.fromEntries(value.split(',').map((field) => (field.includes('=') ? field.split(/=(.*)/s).slice(0, 2) : [field, true])))
      container.mounts.push({ source: fields.source, target: fields.target, readonly: fields.readonly === true })
    } else if (arg.startsWith('-')) {
      process.stderr.write(`container stub: unknown option ${arg}\n`)
      process.exit(125)
    } else {
      container.image = arg
      container.command = args.slice(i + 1)
      break
    }
  }
  mkdirSync(containers, { recursive: true })
  writeFileSync(join(containers, `${container.name}.json`), JSON.stringify(container))
  log({ container })
  process.stdout.write(`${container.name}-id\n`)
  process.exit(0)
}

if (command === 'exec') {
  let workdir = null
  let i = 0
  while (args[i]?.startsWith('-')) {
    if (args[i] === '-w') [workdir, i] = take(i)
    else i++
  }
  const file = join(containers, `${args[i]}.json`)
  if (!existsSync(file)) {
    process.stderr.write(`container stub: no container ${args[i]}\n`)
    process.exit(125)
  }
  const container = JSON.parse(readFileSync(file, 'utf8'))
  const [program, ...rest] = args.slice(i + 1)
  if (program === 'claude' && config.noClaude) {
    log({ name: args[i], program })
    process.stderr.write('exec: "claude": executable file not found in $PATH\n')
    process.exit(127)
  }
  const inside = workdir ?? container.workdir
  // The longest mount target that holds the path decides the host folder.
  const mount = container.mounts.filter((m) => inside === m.target || inside.startsWith(`${m.target}/`)).sort((a, b) => b.target.length - a.target.length)[0]
  const cwd = mount ? join(mount.source, posix.relative(mount.target, inside)) : state
  const image = { PATH: process.env.PATH ?? '', ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot ?? '' } : {}) }
  const env = { ...image, ...container.env }
  log({ name: args[i], program, workdir: inside })
  const run =
    program === 'claude'
      ? spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'claude.mjs'), ...rest], {
          cwd,
          env: { ...env, STUB_STATE: state, STUB_CONTAINER_CWD: inside, STUB_CONTAINER: JSON.stringify(container) },
          stdio: 'inherit',
        })
      : spawnSync(program, rest, { cwd, env, stdio: 'inherit' })
  process.exit(run.status ?? 1)
}

if (command === 'rm') {
  const name = args.filter((arg) => !arg.startsWith('-'))[0]
  rmSync(join(containers, `${name}.json`), { force: true })
  log({ name })
  process.exit(0)
}

process.stderr.write(`container stub: unknown command ${command}\n`)
process.exit(125)

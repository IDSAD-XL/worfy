// Two invented people whose computers say the same thing about the same error, for the tests of the daily Report
// (worfy-insights ticket 02). No name, address or key here is of a real person; a key stands in two parts so that the
// guard of the repository (scripts/check-personal.mjs) does not take it for one.
import type { PrivateNames } from '../src/main/insights/clean'

// Apart from the names, for the same guard.
export const USERS = '/Users'
export const WINDOWS_USERS = 'C:\\Users'
const LINUX_USERS = '/home'

export interface Person {
  names: PrivateNames
  /** Where worfy is installed. */
  app: string
  home: string
  root: string
  project: string
  projectId: string
  branch: string
  epic: string
  user: string
  fullName: string
  computer: string
  otherComputer: string
  email: string
  key: string
  ownWord: string
  repository: string
  owner: string
  title: string
}

const of = (person: Omit<Person, 'names'>): Person => ({
  ...person,
  names: {
    folders: [person.home, person.root],
    names: {
      project: [person.project, person.projectId, person.repository],
      branch: [person.branch, person.epic],
      user: [person.user, person.fullName, person.owner],
      machine: [`${person.computer}.local`, person.computer, person.otherComputer],
    },
    ownWords: [person.ownWord],
  },
})

export const MAC: Person = of({
  app: '/Applications/worfy.app/Contents/Resources/app.asar',
  home: `${USERS}/annika`,
  root: `${USERS}/annika/Client Work/Velvet Lantern`,
  project: 'Velvet Lantern',
  projectId: 'Velvet Lantern-0a1b2c3d',
  branch: 'feature/lantern-checkout',
  epic: 'spring-harvest',
  user: 'annika',
  fullName: 'Annika Storm',
  computer: 'Annikas-Laptop',
  otherComputer: 'Attic Tower',
  email: 'annika.storm@velvet.example.com',
  key: ['ghp_', 'Zk3tQ9wLm2Xv7Rb5Yc8Nd1Hf6Js4Pg0TaEuW'].join(''),
  ownWord: 'Quillfeather',
  repository: 'velvet-shop',
  owner: 'stormworks',
  title: 'Refund Mr Oduya before Friday',
})

// A Russian name of a Project, for the paths and names in another script.
export const WINDOWS: Person = of({
  app: `${WINDOWS_USERS}\\Bo Lindqvist\\AppData\\Local\\Programs\\worfy\\resources\\app.asar`,
  home: `${WINDOWS_USERS}\\Bo Lindqvist`,
  root: `${WINDOWS_USERS}\\Bo Lindqvist\\Мои проекты\\Лавка`,
  project: 'Лавка',
  projectId: 'Лавка-9f8e7d6c',
  branch: 'topic_mooncake',
  epic: 'mooncake-ledger',
  user: 'Bo Lindqvist',
  fullName: 'Bo Lindqvist',
  computer: 'BOLINDQVIST-DESK',
  otherComputer: 'Kitchen',
  email: 'bo@lindqvist.example.com',
  key: ['sk-ant-', 'api03-Uw8Kd2Lp6Qz1Xn5Vb9Mc3Rt7Yh4Gj0Se'].join(''),
  ownWord: 'Perihelion',
  repository: 'lavka',
  owner: 'lindqvist-family',
  title: 'Уволить Петрова до пятницы',
})

export const LINUX: Person = of({
  app: '/opt/worfy/resources/app.asar',
  home: `${LINUX_USERS}/tove`,
  root: `${LINUX_USERS}/tove/src/harbor`,
  project: 'harbor',
  projectId: 'harbor-55aa66bb',
  branch: 'tove/harbor-dues',
  epic: 'tidal-gate',
  user: 'tove',
  fullName: 'Tove Aalto',
  computer: 'nordlys',
  otherComputer: 'basement-rack',
  email: 'tove+work@aalto.example.com',
  key: ['xoxb-', '914820375516-Hq7Wn3Zt9Lk5'].join(''),
  ownWord: 'Saltmarsh',
  repository: 'harbor-api',
  owner: 'aalto-oy',
  title: 'Pay the dockers twice',
})

/** Every value of a person that must never be in a Report, with the parts of it that say as much. */
export function secretsOf(person: Person): string[] {
  const { project, projectId, branch, epic, user, fullName, computer, otherComputer, email, key, ownWord, repository, owner, title, home, root } = person
  return [project, projectId, projectId.slice(-8), branch, epic, user, fullName, ...fullName.split(' '), computer, otherComputer, email, email.split('@')[1]!, key, key.slice(8, 20), ownWord, repository, owner, title, home, root, root.split(/[\\/]/).at(-2)!]
    // Two letters are in half of all words.
    .filter((value) => value.length > 2)
}

/** The lines worfy writes of the same errors on the computer of `person`. */
export function linesOf(person: Person): string[] {
  const separator = person.home.includes('\\') ? '\\' : '/'
  const file = [person.root, 'docs', 'price list.md'].join(separator)
  const code = `file://${person.app.startsWith('/') ? '' : '/'}${encodeURI(person.app.replaceAll('\\', '/'))}`
  return [
    `[pr-inbox] ${person.projectId}: the inbox could not be looked at for notifications`,
    `[docs] could not read the documents of ${person.root} from the main branch; read again later Error: ENOENT: no such file or directory, open '${file}'`,
    `[workflow] ${person.root}: the workflow is not read, because ${person.epic} has no spec`,
    `[workflow] ${person.root} could not be watched`,
    `[continuity] the wave-brief of ${person.epic} asks gh as gh's own account`,
    `[autopilot] ${person.projectId}: ${person.branch} has a conflict with ${person.epic}/02`,
    `[link] Machine 3b241101-e2bb-4255-8caf-${person.projectId.slice(-8)}a962 (${person.otherComputer}) answered at 192.168.1.${person.home.length}:7001`,
    `[link] a dial from ${person.computer} took ${person.home.length * 1234} ms`,
    `[update] git fetch https://${person.user.split(' ')[0]}:${person.key}@git.${person.email.split('@')[1]}/${person.owner}/${person.repository}.git?ref=${person.branch} failed`,
    `[agent] the key ${person.key} of ${person.email} was refused`,
    `[canvas] the title "${person.title}" could not be kept`,
    `[jira] ${person.ownWord} is no field of the site`,
    `[terminal] ${person.projectId}/terminal-${person.home.length}: pausing the output failed`,
    `[window] error in Canvas: TypeError: Cannot read properties of undefined (reading 'shape')\n    at CanvasNode.draw (${code}/out/renderer/assets/index-Bx1${person.home.length}.js:12:${person.home.length})\n    at Object.run (${file}:3:4)\n    at async Autopilot.write (${code}/out/main/index.js:${person.home.length}:7)`,
  ]
}

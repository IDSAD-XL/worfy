// The trash, the canvas MCP server and the folder picker on Windows, over real folders and a real
// symlink to a share nobody answers for (worfy-windows ticket 20). Every call of node:fs is counted
// (counted-fs.ts): none may name a path through the link. Making a symlink on Windows needs
// Developer Mode: without it the cases are skipped, with the reason.
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TRASH_KEEP_MS } from '../../src/shared/ipc/trash'
import type { LayoutNode } from '../../src/shared/layout/types'
import { TrashStore, type TrashLayout } from '../../src/main/layout/trash'
import { canvasForSession, cardIdTaken, cardsFolderAway, type CanvasDeps, type CanvasLayout } from '../../src/main/mcp/canvas-server'
import { browseFolder } from '../../src/main/projects/browse'
import { removeTree } from '../../src/main/storage/remove'
import { canLink, countFsCalls, SHARE, through } from './counted-fs'

const WINDOWS = process.platform === 'win32'
const LINKS = canLink()
const PROJECT = 'demo-0a1b2c3d'

let dir: string
let dataDir: string
let nodes: LayoutNode[]
let now: number

const cardDir = (cardId: string) => join(dataDir, 'cards', cardId)

function trash(): TrashStore {
  const layout: TrashLayout = {
    get: () => ({ layout: { nodes } }) as ReturnType<TrashLayout['get']>,
    apply: (_projectId, op) => {
      if (op.op === 'remove') nodes = nodes.filter((node) => node.id !== op.id)
      else nodes = [...nodes, op.node]
      return { layout: { nodes } } as ReturnType<TrashLayout['get']>
    },
  }
  return new TrashStore({
    dataDirOf: () => dataDir,
    cardPaths: (_projectId, cardId) => ({ folder: cardDir(cardId), data: join(dataDir, 'card-data', `${cardId}.json`) }),
    layout,
    now: () => now,
  })
}
const cardNode = (id: string): LayoutNode => ({ id, kind: 'card', x: 0, y: 0, w: 360, h: 280, data: {} }) as unknown as LayoutNode

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-guards-links-')))
  dataDir = join(dir, 'data')
  mkdirSync(join(dataDir, 'cards'), { recursive: true })
  nodes = []
  now = new Date('2026-10-05T12:00:00Z').getTime()
})

afterEach(() => {
  // removeTree takes a link away as a link: nothing here is followed.
  removeTree(dir)
})

describe.runIf(WINDOWS && LINKS)('a symlink to an unreachable share, on Windows', () => {
  it('in place of a Card folder: the Card goes to the trash as the link it is, with no title; it comes back as a link; purge takes the link away — and no call names a path through it', () => {
    const link = cardDir('away')
    symlinkSync(`${SHARE}\\card`, link, 'dir')
    nodes.push(cardNode('away'))
    const counted = countFsCalls()
    try {
      const store = trash()
      const entry = store.put(PROJECT, 'away')
      expect(entry).toMatchObject({ title: null, hasFiles: true })
      const moved = join(dataDir, 'trash', entry.label, 'card')
      expect(lstatSync(moved).isSymbolicLink()).toBe(true)
      expect(readlinkSync(moved)).toBe(`${SHARE}\\card`)
      expect(readdirSync(join(dataDir, 'cards'))).toEqual([])

      store.restore(PROJECT, entry.label)
      expect(lstatSync(link).isSymbolicLink()).toBe(true)
      expect(readdirSync(join(dataDir, 'trash'))).toEqual([])

      const again = store.put(PROJECT, 'away')
      now += TRASH_KEEP_MS + 1000
      expect(store.purge(PROJECT)).toEqual({ removed: [again.label], putBack: [], refused: [] })
      expect(readdirSync(join(dataDir, 'trash'))).toEqual([])

      for (const path of [link, moved, join(dataDir, 'trash', again.label, 'card')]) expect(through(counted.calls, path), path).toEqual([])
    } finally {
      counted.restore()
    }
  })

  it('in place of the index.html of a Card: the Card goes to the trash with its files and no title, and the file is not opened', () => {
    mkdirSync(cardDir('c1'))
    writeFileSync(join(cardDir('c1'), 'app.js'), '// app')
    const link = join(cardDir('c1'), 'index.html')
    symlinkSync(`${SHARE}\\index.html`, link, 'file')
    nodes.push(cardNode('c1'))
    const counted = countFsCalls()
    try {
      const entry = trash().put(PROJECT, 'c1')
      expect(entry).toMatchObject({ title: null, hasFiles: true })
      expect(through(counted.calls, link)).toEqual([])
      expect(readdirSync(join(dataDir, 'trash', entry.label, 'card')).sort()).toEqual(['app.js', 'index.html'])
    } finally {
      counted.restore()
    }
  })

  it('in place of the Cards folder: the Node goes to the trash alone, a Card is not put back there, and the canvas server asks nothing about an id', () => {
    removeTree(join(dataDir, 'cards'))
    const link = join(dataDir, 'cards')
    symlinkSync(`${SHARE}\\cards`, link, 'dir')
    nodes.push(cardNode('c1'))
    const counted = countFsCalls()
    try {
      const store = trash()
      const entry = store.put(PROJECT, 'c1')
      expect(entry).toMatchObject({ title: null, hasFiles: false })
      expect(cardsFolderAway(link)).toBe(true)
      expect(cardIdTaken(link, 'card-1')).toBe(false)
      expect(through(counted.calls, link)).toEqual([])
    } finally {
      counted.restore()
    }
  })

  it('in place of the Cards folder after a Card went to the trash: the Card is not put back there, the entry stays, and no call names a path through the link', () => {
    mkdirSync(cardDir('c1'))
    writeFileSync(join(cardDir('c1'), 'index.html'), '<title>Clock</title>')
    nodes.push(cardNode('c1'))
    const store = trash()
    const entry = store.put(PROJECT, 'c1')
    expect(entry).toMatchObject({ title: 'Clock', hasFiles: true })
    removeTree(join(dataDir, 'cards'))
    const link = join(dataDir, 'cards')
    symlinkSync(`${SHARE}\\cards`, link, 'dir')
    const counted = countFsCalls()
    try {
      expect(() => store.restore(PROJECT, entry.label)).toThrow('The folder of Card c1 leads off this machine, or cannot be checked; the Card is not put back')
      expect(through(counted.calls, link)).toEqual([])
      expect(readdirSync(join(dataDir, 'trash', entry.label)).sort()).toEqual(['card', 'entry.json'])
    } finally {
      counted.restore()
    }
  })

  it('in place of the images folder after an image went to the trash: the refusal names no file, the entry stays, and no call names a path through the link', () => {
    const file = `${'a'.repeat(32)}.png`
    const images = join(dataDir, 'images')
    mkdirSync(images)
    writeFileSync(join(images, file), 'picture')
    nodes.push({ id: 'pic', kind: 'image', x: 0, y: 0, w: 100, h: 50, data: { file, width: 100, height: 50, mime: 'image/png' } } as unknown as LayoutNode)
    const store = trash()
    const entry = store.put(PROJECT, 'pic')
    expect(entry.hasFiles).toBe(true)
    removeTree(images)
    symlinkSync(`${SHARE}\\images`, images, 'dir')
    const counted = countFsCalls()
    try {
      expect(() => store.restore(PROJECT, entry.label)).toThrow(/^The images folder leads off this machine, or cannot be checked; the image is not put back$/)
      expect(through(counted.calls, images)).toEqual([])
      expect(readdirSync(join(dataDir, 'trash', entry.label)).sort()).toEqual([file, 'entry.json'])
    } finally {
      counted.restore()
    }
  })

  it('in place of the Cards folder when a Session starts: no folder is made through it, and the Session gets its canvas all the same', async () => {
    const cards = join(dataDir, 'cards')
    rmdirSync(cards)
    symlinkSync(`${SHARE}\\cards`, cards, 'dir')
    const repo = join(dir, 'repo')
    mkdirSync(repo)
    const deps: CanvasDeps = {
      projects: () => [{ id: PROJECT, name: 'demo', path: repo }],
      dataDir: () => dataDir,
      layout: { get: () => ({ layout: { nodes } }) as ReturnType<CanvasLayout['get']>, apply: () => ({ layout: { nodes } }) as ReturnType<CanvasLayout['apply']> },
      workflow: () => Promise.resolve({ epics: [], tickets: [], error: null }),
    }
    // A mkdir is counted and refused before it reaches the disk: through the link it would contact the host.
    const counted = countFsCalls({ refuse: ['mkdir'] })
    try {
      const canvas = await canvasForSession({ cwd: repo, resume: undefined }, deps)
      expect(canvas?.attachment.cardsDir).toBe(cards)
      expect(counted.calls.filter((call) => call.startsWith('mkdir '))).toEqual([])
      expect(through(counted.calls, cards)).toEqual([])
    } finally {
      counted.restore()
    }
  })

  it('at the path of a Card id in the Cards folder: the id is taken, and the link is not followed', () => {
    const link = cardDir('card-away')
    symlinkSync(`${SHARE}\\card`, link, 'dir')
    mkdirSync(cardDir('card-1'))
    const counted = countFsCalls()
    try {
      expect(['card-away', 'card-1', 'card-free'].map((id) => cardIdTaken(join(dataDir, 'cards'), id))).toEqual([true, true, false])
      expect(through(counted.calls, link)).toEqual([])
    } finally {
      counted.restore()
    }
  })

  it('among the folders of the folder picker: the link is not in the list, a junction to a folder of this machine is, and no call names a path through the link', async () => {
    const work = join(dir, 'work')
    mkdirSync(join(work, 'repo', '.git'), { recursive: true })
    mkdirSync(join(dir, 'elsewhere', 'clone', '.git'), { recursive: true })
    symlinkSync(join(dir, 'elsewhere', 'clone'), join(work, 'linked'), 'junction')
    const link = join(work, 'assets')
    symlinkSync(`${SHARE}\\assets`, link, 'dir')
    // A .git that is itself a link to the share: it is there, by lstat, and is not followed (worfy-windows ticket 33).
    mkdirSync(join(work, 'shared'))
    const git = join(work, 'shared', '.git')
    symlinkSync(`${SHARE}\\git`, git, 'dir')
    const counted = countFsCalls()
    try {
      const at = performance.now()
      const answer = await browseFolder(work)
      // A call through such a link takes more than a second to fail.
      expect(performance.now() - at).toBeLessThan(1000)
      expect(answer.ok && answer.folders.map((folder) => [folder.name, folder.gitRepo])).toEqual([
        ['linked', true],
        ['repo', true],
        ['shared', true],
      ])
      expect(through(counted.calls, link)).toEqual([])
      expect(through(counted.calls, git)).toEqual([])
    } finally {
      counted.restore()
    }
  })
})

describe.runIf(WINDOWS)('a junction to a folder of this machine, on Windows', () => {
  it('in place of a Card folder: the title is read through it, and the Card goes to the trash as the link it is', () => {
    const behind = join(dir, 'elsewhere', 'card')
    mkdirSync(behind, { recursive: true })
    writeFileSync(join(behind, 'index.html'), '<title>Behind the junction</title>')
    symlinkSync(behind, cardDir('linked'), 'junction')
    nodes.push(cardNode('linked'))
    const entry = trash().put(PROJECT, 'linked')
    expect(entry).toMatchObject({ title: 'Behind the junction', hasFiles: true })
    expect(lstatSync(join(dataDir, 'trash', entry.label, 'card')).isSymbolicLink()).toBe(true)
    expect(readdirSync(behind)).toEqual(['index.html'])
  })

  it.skipIf(LINKS)('the cases with a symlink to a share are skipped: this user may not make a symlink (Developer Mode is off)', () => {
    expect(LINKS).toBe(false)
  })
})

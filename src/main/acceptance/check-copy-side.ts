// The side of the Check copy itself (worfy-guided-acceptance ticket 06): what a worfy with the mark does besides being worfy. It reads
// `ask.json` of its folder, hands what it says to its window (src/renderer/check-copy/), and writes `answer.json`; the worfy
// that started it does the reverse (check-copy.ts). Its window has a name of its own, so nobody takes it for theirs.
//
// The copy ends by itself in three cases: `ask.json` says so, its folder is gone, or the worfy that started it is gone.
// The last is seen on macOS and Linux by the parent of this process, which changes when it ends, so a pid another
// program got since deceives nobody; Windows keeps the old number, and there the process itself is looked for.
import { existsSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { app, BrowserWindow, type NativeImage } from 'electron'
import { checkAnswerFileSchema, checkAskFileSchema, checkCopyAsked, type CheckAnswer, type CheckAsk } from '../../shared/ipc/check-copy'
import { toEveryWindow } from '../broadcast'
import { emit } from '../ipc/index'
import { quietWindows } from '../quiet-windows'
import { appWindows } from '../sign-in-windows'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { dataRoot } from '../storage/paths'
import { isAlive, TALK_POLL_MS } from './check-copy'
import { copyFolder, type CopyFolder } from './check-copy-folder'

/** The title of the copy's window. */
export const COPY_TITLE = 'worfy \u2014 check copy'

export interface SideSystem {
  platform: NodeJS.Platform
  /** The process that started this one, as the system says now. */
  ppid: () => number
  alive: (pid: number) => boolean
  /** Ends the copy. */
  exit: () => void
}

export class CheckCopySide {
  private now: CheckAsk | null = null
  private seq = 0
  private front = 0
  private taken: Buffer | null = null
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly folder: Pick<CopyFolder, 'root' | 'ask' | 'answer' | 'picture'>,
    /** `ask` null: nothing in the window changes. `front`: the window comes to the front. */
    private readonly onAsk: (ask: CheckAsk | null, front: boolean) => void,
    private readonly system: SideSystem,
  ) {}

  /** Reads what to show, and follows it from now on. */
  start(): void {
    this.look()
    this.timer = setInterval(() => this.look(), TALK_POLL_MS)
  }

  stop(): void {
    clearInterval(this.timer)
  }

  /** What the window shows now; null when there is nothing any more. */
  ask(): CheckAsk | null {
    return this.now
  }

  /** The picture of the window as it was when "Something is wrong" was pressed: kept in memory until the answer takes it along. */
  keep(picture: Buffer | null): void {
    this.taken = picture
  }

  /** Writes the answer; one that comes while the copy ends is refused. */
  say(answer: CheckAnswer): void {
    // Without its folder the copy is ending: writing would make the folder again.
    if (this.now === null || !existsSync(this.folder.root)) throw new Error('This check is not open any more')
    let said = answer
    if (answer.kind === 'wrong') {
      const picture = answer.picture ? this.taken : null
      // The file is for the user alone, and the answer names it: written before it.
      if (picture !== null) writeFileSync(this.folder.picture, picture, { mode: 0o600 })
      said = { ...answer, picture: picture !== null }
    }
    this.seq += 1
    writeJsonFile(this.folder.answer, checkAnswerFileSchema, { version: 1, seq: this.seq, answer: said }, { mode: 0o600 })
  }

  private look(): void {
    let file
    try {
      file = readJsonFile(this.folder.ask, checkAskFileSchema)
    } catch {
      // Windows holds it for a moment, as the other side writes it.
      return
    }
    if (file === undefined || file.ask === null || this.left(file.parent)) {
      this.now = null
      this.stop()
      this.system.exit()
      return
    }
    const { ask, front } = file
    const before = this.now
    const same = before !== null && before.refused?.seq === ask.refused?.seq
    const toFront = before === null || front !== this.front
    if (same && !toFront) return
    this.now = ask
    this.front = front
    this.onAsk(same ? null : ask, toFront)
  }

  private left(parent: number): boolean {
    return this.system.platform === 'win32' ? !this.system.alive(parent) : this.system.ppid() !== parent
  }
}

let side: CheckCopySide | undefined

/** The window of the check comes to the front as it opens, and when the person asks for it in the Acceptance view. */
function toFront(window: BrowserWindow | undefined): void {
  if (window === undefined || !quietWindows().takesFocus) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

/** Called once at the start of a Check copy (src/main/index.ts), before its window; `exit` ends it. */
export function startCheckCopySide(exit: () => void): void {
  app.on('browser-window-created', (_event, window) => {
    window.on('page-title-updated', (event) => event.preventDefault())
    window.setTitle(COPY_TITLE)
  })
  side = new CheckCopySide(
    copyFolder(dirname(dataRoot())),
    (ask, front) => {
      if (ask !== null) toEveryWindow((client) => emit(client, checkCopyAsked, ask))
      if (front) toFront(appWindows(BrowserWindow.getAllWindows())[0])
    },
    { platform: process.platform, ppid: () => process.ppid, alive: isAlive, exit },
  )
  side.start()
}

/** The side of the copy this worfy is; undefined in every other worfy, which starts none (src/main/index.ts). */
export const appCheckCopySide = (): CheckCopySide | undefined => side

/** How long the system has for the picture: the person waits for the field to write in. */
const PICTURE_WITHIN_MS = 3_000

/** Takes the picture of the window for a "Something is wrong". False: the system gave none, or not in time. */
export async function takePicture(of: CheckCopySide, capture: () => Promise<Pick<NativeImage, 'isEmpty' | 'toPNG'>>, within = PICTURE_WITHIN_MS): Promise<boolean> {
  of.keep(null)
  let timer: NodeJS.Timeout | undefined
  try {
    const image = await Promise.race([capture(), new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), within)))])
    if (image === null || image.isEmpty()) return false
    of.keep(image.toPNG())
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

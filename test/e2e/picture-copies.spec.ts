import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { ms } from '../time-scale'
import { launchApp, type LaunchedApp } from './helpers'

// The copy of a picture a tile asks for (`?width=`) made by the hidden renderer of the built app (worfy-polish ticket
// 228, src/main/images/copy-renderer.ts): the real Chromium, the app's preload on its data: page, and the IPC both ways,
// which the contract tests replace. The first copy is made in main while the page is not ready yet; once it is, a copy
// of another PNG is made by the page — the count main keeps in e2e runs (`globalThis.worfyPictureCopies`, under the
// fake agent) says who made it — and is a JPEG 480 px wide. On macOS a PNG is QuickLook's, so this runs on Windows and
// Linux. The app also quits as before with the hidden renderer open.

let launched: LaunchedApp | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
})

type Outcomes = Record<'off-main' | 'not-ready' | 'timeout' | 'error' | 'empty', number>

test('a tile’s copy of a PNG is made by the hidden renderer, not by main', async () => {
  test.skip(process.platform === 'darwin', 'on macOS QuickLook makes the copy of a PNG')
  launched = await launchApp()
  const { app, dataDir } = launched
  const images = join(dataDir, 'attachments', 'images')
  mkdirSync(images, { recursive: true })
  // A screenshot-sized PNG, opaque white, made by main's own encoder; each copy asked for is of a file of its own.
  const picture = Buffer.from(
    await app.evaluate(({ nativeImage }) => nativeImage.createFromBitmap(Buffer.alloc(1600 * 1000 * 4, 0xff), { width: 1600, height: 1000 }).toPNG().toString('base64')),
    'base64',
  )
  /** Asks for the copy of a new picture, as a tile does: its status, type, and the width of what came back. */
  const copyOf = async (index: number) => {
    const name = `${index.toString(16).padStart(64, '0')}.png`
    writeFileSync(join(images, name), picture)
    return app.evaluate(async ({ net, nativeImage }, url) => {
      const response = await net.fetch(url)
      const bytes = Buffer.from(await response.arrayBuffer())
      return { status: response.status, type: response.headers.get('Content-Type'), width: nativeImage.createFromBuffer(bytes).getSize().width }
    }, `worfy-image://attachments/${name}?width=480`)
  }
  const outcomes = () => app.evaluate(() => (globalThis as unknown as { worfyPictureCopies: () => Outcomes }).worfyPictureCopies())

  // The first copy starts the hidden renderer, and main makes it without waiting for the page.
  expect(await copyOf(1)).toEqual({ status: 200, type: 'image/jpeg', width: 480 })
  expect(await outcomes()).toMatchObject({ 'off-main': 0, 'not-ready': 1 })

  // Once the page is ready, the next new picture is the page's.
  let index = 2
  await expect
    .poll(
      async () => {
        expect(await copyOf(index++)).toEqual({ status: 200, type: 'image/jpeg', width: 480 })
        return (await outcomes())['off-main']
      },
      { timeout: ms(20_000), message: 'a copy made by the hidden renderer' },
    )
    .toBe(1)
  expect(await outcomes()).toMatchObject({ timeout: 0, error: 0, empty: 0 })
})

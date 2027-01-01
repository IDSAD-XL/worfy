// The icon of the app, which iOS shows on the Home Screen and in every notification. Without one both show a white square.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const MOBILE = join(import.meta.dirname, '..')

it('the app has an icon as Apple takes it: 1024 by 1024, and no transparency', async () => {
  const { default: config } = (await import(join(MOBILE, 'app.config.ts'))) as { default: { icon?: string } }
  expect(config.icon).toBe('./assets/icon.png')
  const png = readFileSync(join(MOBILE, config.icon!))
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  // The first chunk: width, height, bits of a colour, and the kind of the picture, where 2 is red, green and blue alone.
  expect(png.subarray(12, 16).toString()).toBe('IHDR')
  expect([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]]).toEqual([1024, 1024, 8, 2])
  // A picture of that kind may still name one colour that is not shown.
  expect(png.includes('tRNS')).toBe(false)
})

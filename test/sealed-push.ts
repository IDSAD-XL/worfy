// Opens a push as the iPhone does (mobile/modules/worfy-link/ios/Push/SealedPush.swift), for the tests: worfy itself only seals.
// Written apart from src/shared/phone-push.ts, so that a mistake there is not made here as well.
import { createDecipheriv } from 'node:crypto'

/** The whole plain text, with the spaces at its end. Throws when it cannot be opened. */
export function openPush(text: string, key: Uint8Array): string {
  const all = Buffer.from(text, 'base64')
  if (all[0] !== 1) throw new Error(`version ${all[0]}`)
  const cipher = createDecipheriv('aes-256-gcm', key, all.subarray(1, 13), { authTagLength: 16 })
  cipher.setAAD(all.subarray(0, 1))
  cipher.setAuthTag(all.subarray(-16))
  return Buffer.concat([cipher.update(all.subarray(13, -16)), cipher.final()]).toString('utf8')
}

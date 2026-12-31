// The proof of a pairing code: SPAKE2 of RFC 9382 for P-256, with SHA-256, HKDF and HMAC, as src/main/link/pairing.ts of worfy
// has it. Not shared with it: that one stands on node:crypto. The vectors of the RFC hold both (test/pairing.test.ts).
// The arithmetic is that of @noble/curves, whose steps do not depend on a secret.
import { p256 } from '@noble/curves/nist.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js'

const Point = p256.Point
const ORDER = Point.Fn.ORDER
/** The base point without the table noble makes for its own on first use: here it is multiplied once in a pairing. */
const BASE = Point.fromAffine(Point.BASE.toAffine())
/** RFC 9382, section 6. */
const M = Point.fromHex('02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f')
const N = Point.fromHex('03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49')

export type Role = 'A' | 'B'

export const ascii = (text: string): Uint8Array => Uint8Array.from(text, (letter) => letter.charCodeAt(0))
const numberOf = (hex: string): bigint => BigInt(`0x${hex}`)

/** The secret both sides make of the code: 40 bytes of scrypt, modulo the order. */
export const scalarOf = (hex: string): bigint => numberOf(hex) % ORDER
/** 1 up to the order, evenly: 48 random bytes. */
export const secretOf = (hex: string): bigint => (numberOf(hex) % (ORDER - 1n)) + 1n

export const shareOf = (role: Role, w: bigint, secret: bigint): Uint8Array => (role === 'A' ? M : N).multiply(w).add(BASE.multiply(secret)).toBytes(false)

function field(value: Uint8Array): Uint8Array {
  const length = new Uint8Array(8)
  // Little-endian; nothing here is longer than 65 bytes.
  length[0] = value.length
  return concatBytes(length, value)
}

export interface Keys {
  ke: Uint8Array
  kcA: Uint8Array
  kcB: Uint8Array
  confirmA: Uint8Array
  confirmB: Uint8Array
}

/** Throws when the other side's share is no uncompressed point of the curve, or gives no key. */
export function keysOf(given: { role: Role; w: bigint; secret: bigint; own: Uint8Array; peer: Uint8Array; idA: Uint8Array; idB: Uint8Array; aad: Uint8Array }): Keys {
  const { role, w, secret, own, peer } = given
  if (peer.length !== 65 || peer[0] !== 4) throw new Error('not a share')
  const point = Point.fromBytes(peer)
  point.assertValidity()
  const shared = point.subtract((role === 'A' ? N : M).multiply(w))
  if (shared.is0()) throw new Error('no key')
  const k = shared.multiply(secret)
  const [pA, pB] = role === 'A' ? [own, peer] : [peer, own]
  const transcript = concatBytes(...[given.idA, given.idB, pA, pB, k.toBytes(false), hexToBytes(w.toString(16).padStart(64, '0'))].map(field))
  const digest = sha256(transcript)
  const confirmation = hkdf(sha256, digest.subarray(16), undefined, concatBytes(ascii('ConfirmationKeys'), given.aad), 32)
  const [kcA, kcB] = [confirmation.subarray(0, 16), confirmation.subarray(16)]
  return { ke: digest.subarray(0, 16), kcA, kcB, confirmA: hmac(sha256, kcA, transcript), confirmB: hmac(sha256, kcB, transcript) }
}

/** Compares without stopping at the first difference. */
export const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.reduce((all, byte, at) => all | (byte ^ (b[at] ?? 0)), 0) === 0

export { bytesToHex, hexToBytes }

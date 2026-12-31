// The arithmetic of a pairing in JavaScript: the vectors of RFC 9382, and the shares nobody may send.
import { scryptSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { p256 } from '@noble/curves/nist.js'
import { describe, expect, it } from 'vitest'
import { codeScalar } from '../../src/main/link/pairing'
import { ascii, bytesToHex, hexToBytes, keysOf, same, scalarOf, secretOf, shareOf } from '../src/link/spake2'

/** RFC 9382, Appendix B, "SPAKE2(P256-SHA256-HKDF-HMAC)": the four pairs of names, with no associated data. */
const VECTORS = [
  {
    idA: 'server',
    idB: 'client',
    w: '2ee57912099d31560b3a44b1184b9b4866e904c49d12ac5042c97dca461b1a5f',
    x: '43dd0fd7215bdcb482879fca3220c6a968e66d70b1356cac18bb26c84a78d729',
    y: 'dcb60106f276b02606d8ef0a328c02e4b629f84f89786af5befb0bc75b6e66be',
    pA: '04a56fa807caaa53a4d28dbb9853b9815c61a411118a6fe516a8798434751470f9010153ac33d0d5f2047ffdb1a3e42c9b4e6be662766e1eeb4116988ede5f912c',
    pB: '0406557e482bd03097ad0cbaa5df82115460d951e3451962f1eaf4367a420676d09857ccbc522686c83d1852abfa8ed6e4a1155cf8f1543ceca528afb591a1e0b7',
    ke: '0e0672dc86f8e45565d338b0540abe69',
    kcA: '00c12546835755c86d8c0db7851ae86f',
    kcB: 'a9fa3406c3b781b93d804485430ca27a',
    confirmA: '58ad4aa88e0b60d5061eb6b5dd93e80d9c4f00d127c65b3b35b1b5281fee38f0',
    confirmB: 'd3e2e547f1ae04f2dbdbf0fc4b79f8ecff2dff314b5d32fe9fcef2fb26dc459b',
  },
  {
    idA: '',
    idB: 'client',
    w: '0548d8729f730589e579b0475a582c1608138ddf7054b73b5381c7e883e2efae',
    x: '403abbe3b1b4b9ba17e3032849759d723939a27a27b9d921c500edde18ed654b',
    y: '903023b6598908936ea7c929bd761af6039577a9c3f9581064187c3049d87065',
    pA: '04a897b769e681c62ac1c2357319a3d363f610839c4477720d24cbe32f5fd85f44fb92ba966578c1b712be6962498834078262caa5b441ecfa9d4a9485720e918a',
    pB: '04e0f816fd1c35e22065d5556215c097e799390d16661c386e0ecc84593974a61b881a8c82327687d0501862970c64565560cb5671f696048050ca66ca5f8cc7fc',
    ke: '642f05c473c2cd79909f9a841e2f30a7',
    kcA: 'c6be376fc7cd1301fd0a13adf3e7bffd',
    kcB: 'b7243f4ae60440a49b3f8cab3c1fba07',
    confirmA: '47d29e6666af1b7dd450d571233085d7a9866e4d49d2645e2df975489521232b',
    confirmB: '3313c5cefc361d27fb16847a91c2a73b766ffa90a4839122a9b70a2f6bd1d6df',
  },
  {
    idA: 'server',
    idB: '',
    w: '626e0cdc7b14c9db3e52a0b1b3a768c98e37852d5db30febe0497b14eae8c254',
    x: '07adb3db6bc623d3399726bfdbfd3d15a58ea776ab8a308b00392621291f9633',
    y: 'b6a4fc8dbb629d4ba51d6f91ed1532cf87adec98f25dd153a75accafafedec16',
    pA: '04f88fb71c99bfffaea370966b7eb99cd4be0ff1a7d335caac4211c4afd855e2e15a873b298503ad8ba1d9cbb9a392d2ba309b48bfd7879aefd0f2cea6009763b0',
    pB: '040c269d6be017dccb15182ac6bfcd9e2a14de019dd587eaf4bdfd353f031101e7cca177f8eb362a6e83e7d5e729c0732e1b528879c086f39ba0f31a9661bd34db',
    ke: '005184ff460da2ce59062c87733c299c',
    kcA: 'f3da53604f0aeecea5a33be7bddf6edf',
    kcB: '9e3f86848736f159bd92b6e107ec6799',
    confirmA: 'bc9f9bbe99f26d0b2260e6456e05a86196a3307ec6663a18bf6ac825736533b2',
    confirmB: 'c2370e1bf813b086dff0d834e74425a06e6390f48f5411900276dcccc5a297ec',
  },
  {
    idA: '',
    idB: '',
    w: '7bf46c454b4c1b25799527d896508afd5fc62ef4ec59db1efb49113063d70cca',
    x: '8cef65df64bb2d0f83540c53632de911b5b24b3eab6cc74a97609fd659e95473',
    y: 'd7a66f64074a84652d8d623a92e20c9675c61cb5b4f6a0063e4648a2fdc02d53',
    pA: '04a65b367a3f613cf9f0654b1b28a1e3a8a40387956c8ba6063e8658563890f46ca1ef6a676598889fc28de2950ab8120b79a5ef1ea4c9f44bc98f585634b46d66',
    pB: '04589f13218822710d98d8b2123a079041052d9941b9cf88c6617ddb2fcc0494662eea8ba6b64692dc318250030c6af045cb738bc81ba35b043c3dcb46adf6f58d',
    ke: 'fc6374762ba5cf11f4b2caa08b2cd1b9',
    kcA: '5dbd2f477166b7fb6d61febbd77a5563',
    kcB: '7689b4654407a5faeffdc8f18359d8a3',
    confirmA: 'dfb4db8d48ae5a675963ea5e6c19d98d4ea028d8e898dad96ea19a80ade95dca',
    confirmB: 'd0f0609d1613138d354f7e95f19fb556bf52d751947241e8c7118df5ef0ae175',
  },
]

describe('SPAKE2 of RFC 9382', () => {
  it('has the vectors worfy itself is held to', () => {
    const own = readFileSync(join(import.meta.dirname, '../../test/contract/link-pairing.test.ts'), 'utf8').replace(/\s/g, '')
    for (const vector of VECTORS) for (const key of ['w', 'x', 'y', 'pA', 'pB'] as const) expect(own).toContain(vector[key].slice(0, 32))
  })

  it.each(VECTORS)('gives the shares, the key and the confirmations of "$idA" and "$idB" on both sides', (vector) => {
    const w = BigInt(`0x${vector.w}`)
    const ids = { idA: ascii(vector.idA), idB: ascii(vector.idB), aad: new Uint8Array() }
    const pA = shareOf('A', w, BigInt(`0x${vector.x}`))
    const pB = shareOf('B', w, BigInt(`0x${vector.y}`))
    expect([bytesToHex(pA), bytesToHex(pB)]).toEqual([vector.pA, vector.pB])
    const a = keysOf({ role: 'A', w, secret: BigInt(`0x${vector.x}`), own: pA, peer: pB, ...ids })
    const b = keysOf({ role: 'B', w, secret: BigInt(`0x${vector.y}`), own: pB, peer: pA, ...ids })
    for (const keys of [a, b]) expect([keys.ke, keys.kcA, keys.kcB, keys.confirmA, keys.confirmB].map(bytesToHex)).toEqual([vector.ke, vector.kcA, vector.kcB, vector.confirmA, vector.confirmB])
  })

  it('makes of a code what worfy makes of it', async () => {
    const hex = scryptSync('042917', 'worfy-link pairing code', 40, { N: 1 << 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex')
    expect(scalarOf(hex)).toBe(await codeScalar('042917'))
  })

  it('never makes zero of random bytes', () => {
    expect(secretOf('00'.repeat(48))).toBe(1n)
    expect(secretOf('ff'.repeat(48))).toBeGreaterThan(1n)
  })

  it('takes no share that is not an uncompressed point of the curve', () => {
    const [vector] = VECTORS as [(typeof VECTORS)[0]]
    const w = BigInt(`0x${vector.w}`)
    const own = hexToBytes(vector.pA)
    const take = (peer: Uint8Array) => () => keysOf({ role: 'A', w, secret: 7n, own, peer, idA: own, idB: own, aad: own })
    expect(take(hexToBytes(vector.pB))).not.toThrow()
    const off = hexToBytes(vector.pB)
    off[64] = (off[64] ?? 0) ^ 1
    expect(take(off)).toThrow()
    expect(take(Uint8Array.of(2, ...hexToBytes(vector.pB).subarray(1, 33)))).toThrow('not a share')
    expect(take(new Uint8Array(65))).toThrow('not a share')
    // The blind itself: what is left without it is no point to make a key of.
    expect(take(blindOf(w))).toThrow('no key')
  })

  it('compares whole', () => {
    expect(same(Uint8Array.of(1, 2), Uint8Array.of(1, 2))).toBe(true)
    expect(same(Uint8Array.of(1, 2), Uint8Array.of(1, 3))).toBe(false)
    expect(same(Uint8Array.of(1, 2), Uint8Array.of(1))).toBe(false)
  })
})

/** N times w: the share of B whose secret is zero. */
function blindOf(w: bigint): Uint8Array {
  const [one, two] = [shareOf('B', w, 1n), shareOf('B', w, 2n)]
  // shareOf(secret 1) minus the base point: 2 * (w N + P) - (w N + 2 P) = w N.
  const point = p256.Point.fromBytes(one).double().subtract(p256.Point.fromBytes(two))
  return point.toBytes(false)
}

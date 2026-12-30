// Who may send: this file alone decides it. Today that is one computer owner with one key; another way, a key for each friend say,
// takes the place of isSender and nothing else changes.

export interface SenderEnv {
  /** A secret of the Worker (README.md): the SHA-256 of the key, so that the key itself is on the owner's computer alone. */
  SENDER_KEY_HASH?: string
}

export async function sha256(text: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Of the Workers runtime, not of the Web Crypto standard: the types of Node do not know it. */
type WorkersSubtle = typeof crypto.subtle & { timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean }

/** Whether the request comes from somebody who may send. A key that is wrong, missing or not set yet is one and the same `false`. */
export async function isSender(request: Request, { SENDER_KEY_HASH = '' }: SenderEnv): Promise<boolean> {
  // 32 random bytes in hex, and nothing else counts as a key: nobody guesses one, so nothing here has to slow a guess down.
  const key = /^Bearer ([0-9a-f]{64})$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  const expected = SENDER_KEY_HASH.trim().toLowerCase()
  if (!key || !/^[0-9a-f]{64}$/.test(expected)) return false
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
  // In a time that says nothing of where the two differ.
  return (crypto.subtle as WorkersSubtle).timingSafeEqual(bytes(await sha256(key.toLowerCase())), bytes(expected))
}

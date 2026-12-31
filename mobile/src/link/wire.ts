// What the phone does for the Link outside JavaScript: sockets with TLS, the Keychain, one folder of files, Bonjour. The Swift
// module does it on a phone (modules/worfy-link), src/demo/ in a UI test, test/node-wire.ts in the tests of Node.
// Everything the two sides say to each other is written in JavaScript: pairing.ts, connection.ts, computers.ts.

/** This phone: made once, kept in the Keychain, and the same for every computer. `fingerprint`: the SHA-256 of its certificate, hex. */
export interface Phone {
  id: string
  name: string
  fingerprint: string
}

/** What came of opening a socket. `refused`: the computer answered the request itself, with an HTTP status and a text. */
export type Opened =
  | { how: 'open'; fingerprint: string }
  | { how: 'refused'; status: number; body: string }
  /** The certificate there is not the one kept for this computer. The token was not sent. */
  | { how: 'stranger' }
  /** `denied`: iOS does not let the app into the local network. */
  | { how: 'unreachable'; why: string; denied?: boolean }

/** What of a linked computer never comes back to JavaScript once it is kept. */
export interface Secrets {
  token: string
  /** The SHA-256 of the computer's certificate, hex. */
  fingerprint: string
}

/** A worfy that Bonjour sees. A claim, not a proof: anybody in the network may announce any id. */
export interface Nearby {
  id: string
  name: string
  /** `host:port` */
  address: string
  /** null: it announces none. */
  protocol: number | null
}

/** A type, not an interface: Expo asks for one that has an index. */
export type WireEvents = {
  message(event: { socket: number; text: string }): void
  /** A part of a long message came, and the rest is on its way. About one in a second. */
  part(event: { socket: number }): void
  pong(event: { socket: number }): void
  /** `code`: of the close frame, null when the connection broke off without one. */
  closed(event: { socket: number; code: number | null; why: string }): void
  /** Everything Bonjour sees now. */
  nearby(event: { computers: Nearby[] }): void
  /** The phone is in another network, or in none. */
  network(event: object): void
}

export interface Wire {
  phone(): Promise<Phone>
  /** Random bytes, hex. */
  random(bytes: number): string
  /** scrypt with N = 16384, r = 8, p = 1, hex. In JavaScript it takes longer than all the rest of a pairing. */
  scrypt(password: string, salt: string, bytes: number): Promise<string>

  /**
   * Opens a socket under the number `socket`, which the caller picks. With `computer`, that computer's certificate has to be the
   * kept one before a byte is sent to it, and its token goes along; without, any certificate is taken and told.
   */
  open(socket: number, to: { address: string; path: string; protocol: number; within: number; computer: string | null }): Promise<Opened>
  send(socket: number, text: string): void
  ping(socket: number): void
  close(socket: number, code: number, reason: string): void

  /** The linked computers in the Keychain: `about` is what computers.ts wrote of each. */
  kept(): Promise<{ id: string; about: string }[]>
  /** Keeps a computer; without `secrets` it keeps those it has. */
  keep(id: string, about: string, secrets: Secrets | null): Promise<void>
  drop(id: string): Promise<void>

  /** A file of the app: encrypted by iOS, in no backup, gone with the app. null: there is none. */
  read(name: string): Promise<string | null>
  write(name: string, text: string | null): Promise<void>

  /** Looks for computers in this network, or stops. */
  browse(on: boolean): void

  /** Asks iOS to let the app work on when the person leaves it, for about half a minute, or gives that back. */
  awake(on: boolean): void

  addListener<E extends keyof WireEvents>(name: E, heard: WireEvents[E]): { remove(): void }
}

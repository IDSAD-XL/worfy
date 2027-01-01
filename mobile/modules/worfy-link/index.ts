// The Swift module of the Link (ios/WorfyLinkModule.swift) with its types; src/link/wire.ts says what each call does.
import { NativeModule, requireNativeModule } from 'expo'
import type { Wire, WireEvents } from '../../src/link/wire'
import type { PushWire } from '../../src/push/push'

declare class WorfyLink extends NativeModule<WireEvents> implements Wire {
  /** The scene a UI test asked for (src/demo/computer.ts); empty for the real thing. */
  readonly demo: string
  /** A person measures how soon a chat is there (src/data/use-measure.ts). */
  readonly measure: boolean
  phone: Wire['phone']
  random: Wire['random']
  scrypt: Wire['scrypt']
  open: Wire['open']
  send: Wire['send']
  ping: Wire['ping']
  close: Wire['close']
  kept: Wire['kept']
  keep: Wire['keep']
  drop: Wire['drop']
  read: Wire['read']
  write: Wire['write']
  browse: Wire['browse']
  awake: Wire['awake']
}

export const nativeLink = requireNativeModule<WorfyLink>('WorfyLink')

/** The pushes (ios/WorfyPushModule.swift); src/push/push.ts says what each call does. */
declare class WorfyPush extends NativeModule<{ pressed(): void }> implements PushWire {
  permission: PushWire['permission']
  ask: PushWire['ask']
  address: PushWire['address']
  take: PushWire['take']
}

export const nativePush = requireNativeModule<WorfyPush>('WorfyPush')

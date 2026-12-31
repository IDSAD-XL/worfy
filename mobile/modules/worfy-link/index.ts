// The Swift module of the Link (ios/WorfyLinkModule.swift) with its types. src/link/transport.ts gives its calls the shapes of
// worfy; nothing else imports this file.
import { NativeModule, requireNativeModule } from 'expo'
import type { Wire, WireEvents } from '../../src/link/transport'

declare class WorfyLink extends NativeModule<WireEvents> implements Wire {
  /** Whether a UI test asked for the made-up computer. */
  readonly demo: boolean
  current: Wire['current']
  pair: Wire['pair']
  connect: Wire['connect']
  disconnect: Wire['disconnect']
  forget: Wire['forget']
  invoke: Wire['invoke']
}

export const nativeLink = requireNativeModule<WorfyLink>('WorfyLink')

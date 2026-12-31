// What stands on a page in the place of something that could not be drawn. Without it one such text takes the whole app away: that is
// what React does with an error nobody catches.
import { Component, type ReactNode } from 'react'

interface Props {
  /** What is drawn: with another one it is tried again. */
  of: unknown
  plain: ReactNode
  children: ReactNode
}

export class Plain extends Component<Props, { failed: boolean; of: unknown }> {
  override state = { failed: false, of: this.props.of }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  static getDerivedStateFromProps({ of }: Props, state: { of: unknown }): { failed: boolean; of: unknown } | null {
    return Object.is(of, state.of) ? null : { failed: false, of }
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.plain : this.props.children
  }
}

// @vitest-environment jsdom
// A line of a chat that cannot be drawn: src/kit/plain.ts.
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Plain } from '../src/kit/plain'

function Drawn({ text }: { text: string }): ReactNode {
  if (text.includes('broken')) throw new Error('cannot be drawn')
  return <b>{text}</b>
}
const line = (text: string) => (
  <Plain of={text} plain={`as it is: ${text}`}>
    <Drawn text={text} />
  </Plain>
)

it('stands there with its own letters, and takes neither the others nor the next text of its place away', async () => {
  const [page, errors] = [document.createElement('div'), vi.fn()]
  const root = createRoot(page, { onCaughtError: errors })
  const shows = (...texts: string[]): void => root.render(texts.map((text, at) => <p key={at}>{line(text)}</p>))
  shows('one', 'broken', 'three')
  await vi.waitFor(() => expect(page.innerHTML).toBe('<p><b>one</b></p><p>as it is: broken</p><p><b>three</b></p>'))
  expect(errors).toHaveBeenCalledOnce()
  // A list draws another line into the place of one that is out of sight.
  shows('one', 'two', 'three')
  await vi.waitFor(() => expect(page.innerHTML).toBe('<p><b>one</b></p><p><b>two</b></p><p><b>three</b></p>'))
  root.unmount()
})

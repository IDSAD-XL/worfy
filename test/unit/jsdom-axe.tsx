// axe-core in a component test (worfy-ticket-path ticket 04): the engine of the e2e scans (test/e2e/axe.ts), reached
// through @axe-core/playwright, the package that brings it; it is no dependency of its own. jsdom paints nothing, so
// colour contrast stays with the e2e scans; every other rule axe runs by default is checked.
import { createRequire } from 'node:module'

interface AxeResults {
  violations: { id: string; nodes: { html: string }[] }[]
}

interface Axe {
  run(context: Element, options: { rules: Record<string, { enabled: boolean }> }): Promise<AxeResults>
}

const axe = createRequire(createRequire(import.meta.url).resolve('@axe-core/playwright'))('axe-core') as Axe

/** axe's violations inside `element`, one line each: the rule and the elements it found. */
export async function axeViolations(element: Element): Promise<string[]> {
  const results = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } })
  return results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html).join(' | ')}`)
}

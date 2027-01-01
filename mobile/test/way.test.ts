// The way of a pressed push through the pages (src/push/push.ts), by the routers of React Navigation itself. That App.tsx goes it:
// uitests/simulator.test.ts.
import { describe, expect, it, vi } from 'vitest'
import { mayOpen, toOverview } from '../src/push/push'

type Router = (options: object) => { getStateForAction(state: State, action: object, options: object): unknown }
// Not an import: the type check of the root reads this file also where mobile/node_modules is not installed.
const { StackRouter, TabRouter } = await vi.importActual<{ StackRouter: Router; TabRouter: Router }>('@react-navigation/routers')

type State = { key: string; index: number; routes: { key: string; name: string; state?: State }[] }
const stack = (key: string, ...names: string[]): State => ({ key, index: names.length - 1, routes: names.map((name) => ({ key: `${key} ${name}`, name })) })
/** The pages over the tabs, the tab that is open, and the pages of both. */
function pages({ over = [], tab, overview = ['Overview'], projects = ['Projects'] }: { over?: string[]; tab: 0 | 1; overview?: string[]; projects?: string[] }): State {
  const root = stack('root', 'Home', ...over)
  const tabs = { ...stack('tabs', 'OverviewTab', 'ProjectsTab'), index: tab }
  tabs.routes[0]!.state = stack('own', ...overview)
  tabs.routes[1]!.state = stack('theirs', ...projects)
  root.routes[0]!.state = tabs
  return root
}

/** Does `action` where it belongs, as the navigators do. */
function after(state: State, action: { target?: string | undefined }): State {
  if (state.key !== action.target) return { ...state, routes: state.routes.map((route) => (route.state === undefined ? route : { ...route, state: after(route.state, action) })) }
  const router = state.key === 'tabs' ? TabRouter({}) : StackRouter({})
  const options = { routeNames: state.routes.map(({ name }) => name), routeParamList: {}, routeGetIdList: {} }
  const whole = { ...state, stale: false, type: state.key === 'tabs' ? 'tab' : 'stack', routeNames: options.routeNames, history: [], preloadedRoutes: [], preloadedRouteKeys: [] }
  return router.getStateForAction(whole, action, options) as State
}
const openPage = (state: State): string => {
  const route = state.routes[state.index]!
  return route.state === undefined ? route.name : openPage(route.state)
}

describe('a pressed push leads to Overview', () => {
  it.each<[string, Parameters<typeof pages>[0], number]>([
    ['from there', { tab: 0 }, 0],
    ['from the page of another thing', { tab: 0, over: ['Need'] }, 1],
    ['from a Project of that tab', { tab: 0, overview: ['Overview', 'Project'] }, 1],
    ['from the tab Projects', { tab: 1 }, 1],
    ['from a chat over a Project over the other tab, with another Project open there', { tab: 1, over: ['Chat'], overview: ['Overview', 'Project'], projects: ['Projects', 'Project'] }, 3],
    ['from the page of the computers', { tab: 1, over: ['Computers', 'Link'] }, 2],
  ])('%s', (_what, open, many) => {
    const before = pages(open)
    const steps = toOverview(before)
    expect(steps).toHaveLength(many)
    const now = steps.reduce<State>(after, before)
    expect(openPage(now)).toBe('Overview')
    expect(mayOpen(openPage(now))).toBe(true)
    // The other tab stays as it was.
    expect(now.routes[0]!.state!.routes[1]!.state).toEqual(before.routes[0]!.state!.routes[1]!.state)
  })

  it('and nowhere when the pages are not made yet, or no computer is linked', () => {
    expect(toOverview(undefined)).toEqual([])
    expect(toOverview({ routes: [{ name: 'Home' }] })).toEqual([])
    expect(toOverview(stack('root', 'Home'))).toEqual([])
  })

  it('a thing opens over nothing else', () => {
    expect(['Home', 'Projects', 'Project', 'Need', 'Computers', undefined].map(mayOpen)).toEqual([false, false, false, false, false, false])
  })
})

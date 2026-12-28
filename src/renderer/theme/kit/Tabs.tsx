/**
 * Tabs of the kit (worfy-ui-kit ticket 14, ADR-0106), on Base UI's Tabs. Base UI gives the roles
 * (`tablist`, `tab` with `aria-selected` and `aria-controls`, `tabpanel` with `aria-labelledby`) and
 * the roving focus: Tab enters the list in one step, on the selected tab, the arrows move the
 * selection with the focus (`activateOnFocus`), Home and End go to the ends. The panel of the
 * selected tab is the next Tab stop. Only the selected panel is in the DOM. The look is the caller's
 * classes; this file adds none.
 *
 * A list with `focusOnly` (the tabs of the Session view, worfy-polish ticket 552) moves only the focus with the arrows;
 * Enter, Space or a click selects. Base UI keeps its Tab stop on the tab focused last: there the kit takes it back to
 * the selected one once the focus has left the list.
 */
import { Tabs as BaseTabs } from '@base-ui/react/tabs'
import { createContext, useContext, useState, type ButtonHTMLAttributes, type FocusEvent, type HTMLAttributes, type ReactElement, type ReactNode, type Ref } from 'react'

const SelectedTab = createContext<string | null>(null)
/** Whether the Tab stop is the selected tab's whatever was focused last: a `focusOnly` list the focus is not in. */
const StopOnSelected = createContext(false)

export interface TabsProps<T extends string> extends Omit<HTMLAttributes<HTMLElement>, 'onChange' | 'defaultValue' | 'children'> {
  value: T
  onValueChange: (value: T) => void
  /** The element of the root, when it is not a `<div>` (a `<section>`, say). */
  render?: ReactElement
  children: ReactNode
}

export function Tabs<T extends string>({ value, onValueChange, children, ...rest }: TabsProps<T>) {
  return (
    <BaseTabs.Root {...rest} value={value} onValueChange={(next: T) => onValueChange(next)}>
      <SelectedTab.Provider value={value}>{children}</SelectedTab.Provider>
    </BaseTabs.Root>
  )
}

export interface TabListProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode
  /** The arrows, Home and End move only the focus; the default is that they select. */
  focusOnly?: boolean
  ref?: Ref<HTMLDivElement>
}

export function TabList({ children, focusOnly = false, onFocus, onBlur, ...rest }: TabListProps) {
  const [inside, setInside] = useState(false)
  const focused = (event: FocusEvent<HTMLDivElement>) => {
    onFocus?.(event)
    setInside(true)
  }
  const blurred = (event: FocusEvent<HTMLDivElement>) => {
    onBlur?.(event)
    if (!event.currentTarget.contains(event.relatedTarget)) setInside(false)
  }
  return (
    <StopOnSelected.Provider value={focusOnly && !inside}>
      <BaseTabs.List {...rest} onFocus={focused} onBlur={blurred} activateOnFocus={!focusOnly}>
        {children}
      </BaseTabs.List>
    </StopOnSelected.Provider>
  )
}

export interface TabProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'type'> {
  value: string
}

/** A tab: a native `<button type="button" role="tab">`. */
export function Tab({ value, ...rest }: TabProps) {
  const selected = useContext(SelectedTab)
  const stop = useContext(StopOnSelected) ? { tabIndex: value === selected ? 0 : -1 } : {}
  return <BaseTabs.Tab {...rest} {...stop} value={value} />
}

export interface TabPanelProps extends HTMLAttributes<HTMLDivElement> {
  value: string
  children: ReactNode
  ref?: Ref<HTMLDivElement>
}

/** The panel of the tab with the same value, named by that tab (`aria-labelledby`). */
export function TabPanel({ value, children, ...rest }: TabPanelProps) {
  return (
    <BaseTabs.Panel {...rest} value={value}>
      {children}
    </BaseTabs.Panel>
  )
}

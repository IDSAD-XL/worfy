import { fireEvent } from '@testing-library/react'

/** Chooses the option `value` of an own Select as a person does: a click opens the list, a click on the option takes it. */
export function chooseOption(select: HTMLElement, value: string): void {
  fireEvent.click(select)
  const list = document.getElementById(select.getAttribute('aria-controls') ?? '')
  const option = [...(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].find((each) => each.dataset['value'] === value)
  if (option === undefined) throw new Error(`no option «${value}» in the list of ${select.getAttribute('data-testid') ?? select.id}`)
  fireEvent.click(option)
}

/** The labels of the options of an own Select, read from its open list; the list is closed again. */
export function optionLabels(select: HTMLElement): (string | null)[] {
  fireEvent.click(select)
  const list = document.getElementById(select.getAttribute('aria-controls') ?? '')
  const labels = [...(list?.querySelectorAll('.w-select-option__label') ?? [])].map((label) => label.textContent)
  fireEvent.click(select)
  return labels
}

/** The value an own Select shows. */
export const valueOf = (select: HTMLElement): string | undefined => select.dataset['value']

/** Whether an own Checkbox or RadioOption is ticked. */
export const isTicked = (field: HTMLElement): boolean => field.getAttribute('aria-checked') === 'true'

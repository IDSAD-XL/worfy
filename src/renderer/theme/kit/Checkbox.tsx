/**
 * Checkbox of the kit (worfy-polish ticket 363, ADR-0106), on Base UI's Checkbox, in place of the native
 * `<input type="checkbox">`, which `worfy/own-fields` (eslint.config.js) refuses outside theme/. The box and its text
 * are one native `<button type="button" role="checkbox">` with `aria-checked`: a click on the text ticks it, Space
 * ticks it, Enter does not, and its text is its name unless `aria-label` gives a longer one. Base UI draws a hidden
 * `<input type="checkbox">` (`aria-hidden`, `tabindex=-1`) next to it. The look (choice.css) is shared with RadioOption.
 */
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import type { ButtonHTMLAttributes, Ref } from 'react'
import './choice.css'

export interface CheckboxProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'type' | 'onChange'> {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  ref?: Ref<HTMLButtonElement>
}

export function Checkbox({ checked, onCheckedChange, className, children, ...rest }: CheckboxProps) {
  // Base UI types the props for its default `<span>`; with `nativeButton` they land on the button.
  const props = rest as Omit<BaseCheckbox.Root.Props, 'checked' | 'onCheckedChange'>
  return (
    <BaseCheckbox.Root
      {...props}
      checked={checked}
      onCheckedChange={(next) => onCheckedChange(next)}
      nativeButton
      render={(own) => <button {...own} type="button" />}
      className={className === undefined ? 'w-choice' : `w-choice ${className}`}
    >
      <span className="w-choice__box" aria-hidden="true">
        <svg className="w-choice__check" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 8.5l3.4 3.4L13 4.8" />
        </svg>
      </span>
      {children === undefined ? null : <span className="w-choice__text">{children}</span>}
    </BaseCheckbox.Root>
  )
}

# Code story — worfy-polish 363: Integrations: свои компоненты вместо системных, отступы, и lint, который не пускает системные обратно

Kind: pr · Epic: worfy-polish · Ticket: 363 · PR: - · Language: ru

## 1. Что было не так

Строка Integration была собрана из системных `<select>`, checkbox и radio, подписи слипались с полями, а «Accounts» показывался и там, где выбирать не из чего. Правила «только свои компоненты» нигде не было.

- Требование: [Что происходит](../issues/363-integrations-на-своих-компонентах.md#что-происходит)

## 2. Свой Checkbox

Code: `src/renderer/theme/kit/Checkbox.tsx:18-38` · key lines: 23, 25, 27

```tsx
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
```

- Что делает: рисует одну native `<button role="checkbox">`, внутри неё квадрат и текст; `disabled`, `aria-label` и test id уходят на кнопку.
- Почему здесь: папка `src/renderer/theme/kit/` названа в «Где в коде»; ADR-0106 держит обёртки Base UI в ней.
- Без него: квадрат и подпись остались бы двумя элементами, а вид взялся бы из браузера, а не из `tokens.css`.
- Требование: [Что делаем](../issues/363-integrations-на-своих-компонентах.md#что-делаем)
- Риски и пробелы test-ов: jsdom не превращает Space в нажатие, поэтому Space, Enter и `.check()` проверены в headless Chromium на странице с настоящими компонентами, не в приложении.

## 3. Когда видны Accounts

Code: `src/renderer/integrations/model.ts:150-151` · key lines: 151

```ts
export const accountsShown = (integration: Pick<Integration, 'accounts'>, accounts: readonly { vendor: VendorId }[]): VendorId[] =>
  VENDOR_IDS.filter((vendor) => integrationAccounts(integration, vendor) !== 'all' || accounts.filter((account) => account.vendor === vendor).length >= 2)
```

- Что делает: оставляет Vendor-ов, у которых два аккаунта и больше или у которых выбор уже ограничен.
- Почему здесь: правило в `model.ts`, рядом с `accountsHintNeeded`; папка `src/renderer/integrations/` названа в «Где в коде».
- Без него: при одном аккаунте строка «Claude Code: All Default» ничего бы не говорила, а без второго условия ограничение нельзя было бы ни увидеть, ни снять.
- Требование: [Что делаем](../issues/363-integrations-на-своих-компонентах.md#что-делаем)
- Риски и пробелы test-ов: если разрешённый аккаунт удалён, видны только снятые галочки; почему Integration закрыта, говорит её строка.

## 4. Одинаковые колонки у всех строк

Code: `src/renderer/integrations/integrations.css:74-78` · key lines: 76

```css
.w-int__rows--worfy {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) auto auto auto auto auto;
  column-gap: var(--space-3);
}
```

- Что делает: задаёт колонки всему списку, а каждая строка берёт их через `subgrid`.
- Почему здесь: `integrations.css` лежит в папке из «Где в коде».
- Без него: ширина колонок считалась бы в каждой строке отдельно, и «Enabled» разных строк не стояли бы друг под другом.
- Требование: [Что делаем](../issues/363-integrations-на-своих-компонентах.md#что-делаем)
- Риски и пробелы test-ов: раскладку jsdom не считает; она проверена глазами на снимках в светлой и тёмной теме, широкое и узкое окно.

## 5. Lint-правило и его список

Code: `eslint.config.js:150-155` · key lines: 151, 152, 154

```js
    // The renderer draws its own Select, Checkbox and RadioGroup (ADR-0106, Amendments); src/renderer/theme holds them.
    files: ['src/renderer/**/*.{ts,tsx}'],
    ignores: ['src/renderer/theme/**', ...NATIVE_FIELDS_LEFT],
    plugins: { worfy },
    rules: { 'worfy/own-fields': 'error' },
  },
```

- Что делает: включает `worfy/own-fields` для renderer-а, кроме `theme/` и файлов из `NATIVE_FIELDS_LEFT`.
- Почему здесь: `eslint.config.js` назван в «Где в коде»; правило записано в Amendment к ADR-0106.
- Без него: следующий экран снова мог бы взять системное поле.
- Требование: [Что делаем](../issues/363-integrations-на-своих-компонентах.md#что-делаем)
- Риски и пробелы test-ов: правило не видит `type`, который лежит в переменной или приходит через spread.

## 6. Список только убывает

Code: `test/unit/own-fields-rule.test.ts:61-69` · key lines: 62, 65, 67

```ts
  it('passes the files named in the config, each of which still has a native field: a file without one leaves the list', async () => {
    expect(LEFT.length).toBeGreaterThan(0)
    for (const file of LEFT) {
      const code = readFileSync(join(repoRoot, file), 'utf8')
      expect(await fieldErrors(CHECKBOX, file), file).toEqual([])
      // The same code under a name the list does not have.
      expect((await fieldErrors(code)).length, `${file} has no native field left: take it out of NATIVE_FIELDS_LEFT`).toBeGreaterThan(0)
    }
  })
```

- Что делает: проверяет, что названные файлы проходят и что в каждом ещё есть системное поле.
- Почему здесь: test лежит рядом с другими test-ами lint-правил; отдельной записи о месте нет (not recorded).
- Без него: переделанный файл остался бы в списке, и системное поле могло бы туда вернуться незаметно.
- Требование: [Готово, когда](../issues/363-integrations-на-своих-компонентах.md#готово-когда)
- Риски и пробелы test-ов: новую строку в списке test не запрещает, если в файле есть системное поле: это видно только в diff-е.

## 7. Что сознательно не меняли

- 18 файлов с системными полями вне Integrations: их переводит ticket 365.
- Подсказка под «Accounts» и правила того, кому Integration доступна.

## 8. Как проверено

- Изменённые test-ы с `--repeats 9`, test-ы соседних модулей, `pnpm lint`, `pnpm typecheck` — exit 0. 19 mutant-ов, все красные.
- gate fast, приложение и e2e не запускались: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. У Vendor-а остался один аккаунт, а Integration ограничена другим, уже удалённым. Почему Accounts видны?
Ответ: выбор не «All», поэтому срабатывает первое условие; иначе ограничение нельзя было бы снять.
Строки: `src/renderer/integrations/model.ts:150-151`

### 2. PR убрал из файла последнее системное поле, но не тронул `eslint.config.js`. Что будет?
Ответ: test станет красным: в файле из списка нет системного поля, и строку надо убрать.
Строки: `test/unit/own-fields-rule.test.ts:61-69`

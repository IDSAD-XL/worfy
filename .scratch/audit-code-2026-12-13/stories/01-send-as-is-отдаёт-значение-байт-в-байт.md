# Code story — audit-code-2026-12-13 01: «Send as is» отдаёт агенту и в preview значение байт в байт, со знаками `$` тоже

Kind: pr · Epic: audit-code-2026-12-13 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

«Send as is» открывал placeholder через `opened.replaceAll(placeholder, value)`. Вторым аргументом шла строка, а
`String.prototype.replaceAll` читает в строке замены шаблоны: `$$` даёт `$`, `$&` — сам placeholder, `` $` `` и `$'` —
текст до и после него. Пароль `pa$$w` уходил агенту как `pa$w`, и preview показывал человеку тот же испорченный
текст, потому что идёт через ту же функцию.

- Требование: [Что делаем](../issues/01-send-as-is-отдаёт-значение-байт-в-байт.md#что-делаем)

## 2. Замена идёт функцией

Code: `src/main/agent/session/masking.ts:116-124` · key lines: 120, 121

```ts
function revealIn(text: string, reveal: readonly string[] | undefined, table: PlaceholderTable): string {
  let opened = text
  for (const placeholder of reveal ?? []) {
    const value = table.valueOf(placeholder)
    // A replacer function: a replacement string would read `$$`, `$&`, `` $` `` and `$'` in the value as patterns.
    if (value !== undefined) opened = opened.replaceAll(placeholder, () => value)
  }
  return opened
}
```

- Что делает: подставляет значение placeholder-а через функцию-заменитель; её результат `replaceAll` вставляет как
  есть, без разбора шаблонов `$`.
- Почему здесь: Ticket называет `revealIn` и строку замены; `forDriver()` и `preview()` приходят к ней обе, так что
  одна правка чинит и то, что получает агент, и то, что видит человек.
- Без него: значение со знаком `$` уходит агенту другим, чем его скрыл человек, а preview этого не показывает.
- Требование: [Что делаем](../issues/01-send-as-is-отдаёт-значение-байт-в-байт.md#что-делаем)
- Риски и пробелы test-ов: другой `replaceAll` того же файла (значение → placeholder) оставлен: его строка замены —
  placeholder вида `‹TYPE_N›`, а форма placeholder-а (`src/shared/masking/placeholders.ts`, буквы, `_` и цифры) знака `$`
  не допускает. Остальные `replace` в `src/shared/masking` заменяют на литералы.

## 3. Test: значение со всеми опасными шаблонами

Code: `test/unit/masking-input.test.ts:115-127` · key lines: 118, 125, 126

```ts
  it('gives the driver and the preview the value byte for byte, its `$` signs included', () => {
    // String.prototype.replaceAll reads `$$`, `$&`, `` $` `` and `$'` in a replacement string as patterns.
    const { masker } = bench({ level: 'secrets' })
    const value = 'pa$$w$&rd'
    const placeholder = masker.maskPiece(value, null)
    const choice = { reveal: [placeholder] }
    const sent = masker.message(`login ${placeholder} now`, [], null, choice)
    expect(sent.text).toBe(`login ${placeholder} now`)
    const driver = masker.forDriver(sent.text, [], null, { ...choice, maskedIn: { masker, id: null } })
    // Its only placeholder goes as it is, so no model line follows.
    expect(driver).toBe(`login ${value} now`)
    expect(masker.preview(`login ${placeholder} now`, null, choice)).toBe(driver)
  })
```

- Что делает: скрывает `pa$$w$&rd` через Mask on a selection, открывает его placeholder и требует точный текст у
  `forDriver()` и тот же текст у `preview()`.
- Почему здесь: Ticket называет раздел «Send as is» этого файла.
- Без него: исправление можно откатить, и ни один test этого не заметит: прежние test-ы брали значения без `$`.
- Требование: [Готово, когда, п. 1](../issues/01-send-as-is-отдаёт-значение-байт-в-байт.md#готово-когда)
- Риски и пробелы test-ов: шаблоны `` $` `` и `$'` в значении test не берёт; их закрывает та же функция-заменитель.

## 4. Как проверено

- До исправления `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts` — exit 1: агент получал
  `login pa$w‹SECRET_1›rd now`.
- Mutant «экранировать только `$$`» (`value.replaceAll('$$', () => '$$$$')` строкой замены) — тот же test красный,
  exit 1: `$&` всё ещё вставлял placeholder.
- После исправления `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts test/unit/masking-history.test.ts test/contract/masking-send.test.ts test/contract/masking-link.test.ts test/contract/actions.test.ts test/contract/update-wave-boundary.test.ts`
  — exit 0, 201 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему после исправления у `forDriver()` в этом test-е нет строки для модели, а до исправления она была?
   Ответ: строка добавляется, пока в тексте есть placeholder; `$&` вставлял placeholder обратно, а теперь он открыт.
   Строки: `test/unit/masking-input.test.ts:124-125`
2. Почему человек не видел порчи до исправления?
   Ответ: preview строится через тот же `revealIn`, что и текст агента, и показывал ту же порчу.
   Строки: `test/unit/masking-input.test.ts:126`

## 5. Что нашёл review и что осталось

> VERIFIED
>
> PR #2899 (audit-code-2026-12-13/01), head 4881fb2c1761cf0d8625a0c01ca162a3b14f3ede, lens correctness, depth medium.
>
> - revealIn (src/main/agent/session/masking.ts:121) inserts the value through a replacer function: any value reaches forDriver() and preview() as it is; both go through the same revealIn.
> - Other replacements in masking.ts and src/shared/masking are safe: masking.ts:370 inserts a placeholder whose form ‹[A-Z_]…_N› (placeholders.ts:13, :26) has no `$`; the rest replace with literals or their own patterns.
> - Commands: pnpm install --frozen-lockfile exit 0; six masking test files 319 tests exit 0; pnpm typecheck exit 0. Mutant «string replacement back» — red (the new test). Mutants «replace instead of replaceAll» and «escape only $$ and $&» — survived (test gaps, the code is right).
>
> Low (no block): the test lacks `` $` `` and `$'` values and a placeholder that occurs twice; revealIn reveals placeholders one after another, so a masked value that itself contains another placeholder's text would be replaced again (pre-existing; whether such a selection is possible is unchecked).
>
> Review depth: medium — ticket audit-code-2026-12-13 01
> Review tokens: 64343

Code: `src/main/agent/session/masking.ts:121-121` · key lines: 121

```ts
    if (value !== undefined) opened = opened.replaceAll(placeholder, () => value)
```

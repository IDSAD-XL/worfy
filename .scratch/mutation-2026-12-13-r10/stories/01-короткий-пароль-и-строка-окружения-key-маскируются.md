# Code story — mutation-2026-12-13-r10 01: Короткий пароль и строка окружения `*_KEY` маскируются

Kind: pr · Epic: mutation-2026-12-13-r10 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Masking заменяет секреты placeholder-ами (`‹PASSWORD_1›`) до того, как текст уйдёт модели. Два правила детекторов
Masking не держал ни один test. Mutation testing нашёл два выживших mutant-а: S13-H1 поднимает нижнюю границу длины
секрета с 4 до 8 знаков, и пароль `DB_PASSWORD=hunter2` уходит модели как есть; S13-M1 убирает правило «любое имя
`*_KEY` в строке окружения — секрет», и `ALGOLIA_KEY=…` уходит без маски. Все test-ы при этом оставались зелёными:
самый короткий пароль в них — 9 знаков.

- Требование: [Что происходит](../issues/01-короткий-пароль-и-строка-окружения-key-маскируются.md#что-происходит)

## 2. Правила, которые охраняют test-ы

Code: `src/shared/masking/detectors.ts:226-232` · key lines: 231

```ts
function secretType(name: string, environment: boolean): ValueType | null {
  const upper = name.toUpperCase().replace(/[.-]/g, '_')
  if (/PASSWORD|PASSWD|(?:^|_)PWD$/.test(upper)) return 'PASSWORD'
  if (upper.endsWith('TOKEN')) return 'TOKEN'
  if (upper.includes('SECRET') || /(?:API|ACCESS|PRIVATE|AUTH|SIGNING|ENCRYPTION|MASTER|LICENSE|CLIENT)_?KEY$/.test(upper)) return 'SECRET'
  return environment && upper.endsWith('_KEY') ? 'SECRET' : null
}
```

- Что делает: по имени решает, секрет ли значение присваивания; строка 231 считает секретом любое `*_KEY`, но только
  в строке окружения (`NAME=value`, имя заглавными, без пробелов вокруг `=`). Вторая граница — `value.length >= 4` в
  `plausibleSecret` (`detectors.ts:97`): значение короче 4 знаков секретом не считается. Код не менялся: новые test-ы
  на нём зелёные.
- Почему здесь: Ticket называет эти строки местами выживших mutant-ов S13-H1 и S13-M1; почему граница именно 4 знака —
  not recorded.
- Без него: короткий пароль или ключ стороннего сервиса с именем `*_KEY` уходит модели открытым текстом, а человек
  думает, что Masking его спрятал.
- Требование: [Что происходит](../issues/01-короткий-пароль-и-строка-окружения-key-маскируются.md#что-происходит)
- Риски и пробелы test-ов: значение из 3 знаков (`DB_PASSWORD=abc`) по-прежнему без своего test-а; Ticket его не просит.

## 3. Два новых test-а

Code: `test/unit/masking-engine.test.ts:216-226` · key lines: 217, 219, 223, 225

```ts
  it('masks a password of four to seven characters', () => {
    expect(mask('DB_PASSWORD=hunter2', secrets)).toBe('DB_PASSWORD=‹PASSWORD_1›')
    // Four characters is the shortest value that may be a secret.
    expect(mask('DB_PASSWORD=abcd', secrets)).toBe('DB_PASSWORD=‹PASSWORD_1›')
  })

  it('takes any *_KEY name as a secret in an environment line, not in code', () => {
    expect(mask('ALGOLIA_KEY=fake-algolia-value', secrets)).toBe('ALGOLIA_KEY=‹SECRET_1›')
    const code = 'cache_key = "fake-algolia-value"'
    expect(mask(code, secrets)).toBe(code)
  })
```

- Что делает: первый test требует маску для пароля из 7 знаков и для значения ровно из 4 знаков; второй — маску для
  `ALGOLIA_KEY` в строке окружения и неизменный текст для того же значения под именем `cache_key` в коде.
- Почему здесь: Ticket просит test-ы в блоке «Secrets in assignments and options» этого файла; они стоят сразу после
  test-а `*_PWD`. Значение `fake-algolia-value` не похоже ни на один известный формат ключа и не hex-строка, поэтому
  его ловит только `secretType`.
- Без него: любое из двух ослаблений правил проходит незамеченным.
- Требование: [Готово, когда](../issues/01-короткий-пароль-и-строка-окружения-key-маскируются.md#готово-когда)
- Риски и пробелы test-ов: проверены только присваивания; опции командной строки (`--password abc`) с короткими
  значениями — нет.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts` — exit 0, 114 passed.
- Mutant S13-H1 (`value.length >= 8`): та же команда — exit 1, красный только test коротких паролей.
- Mutant S13-M1 (`return null` на `:231`): та же команда — exit 1, красный только test `*_KEY`.
- Ещё два mutant-а: `value.length > 4` и `environment &&` убрано — exit 1, красные `abcd` и `cache_key` соответственно.
- `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts` — exit 0; `pnpm typecheck` — exit 0;
  `pnpm lint` — exit 0.

## Проверить себя

1. Зачем второй test проверяет `cache_key` в коде, если Ticket про маску `ALGOLIA_KEY`?
   Ответ: без него mutant, который убирает `environment &&`, выживает: правило стало бы маскировать любое `*_key` в
   коде, где это обычное имя переменной.
   Строки: `src/shared/masking/detectors.ts:231`, `test/unit/masking-engine.test.ts:224-225`
2. Почему в первом test-е кроме `hunter2` есть значение `abcd`?
   Ответ: `hunter2` ловит только сдвиг границы за 7 знаков; ровно 4 знака отличают `>= 4` от `> 4`.
   Строки: `src/shared/masking/detectors.ts:97`, `test/unit/masking-engine.test.ts:219`

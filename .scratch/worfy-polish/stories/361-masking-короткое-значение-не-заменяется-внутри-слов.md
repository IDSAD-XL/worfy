# Code story — worfy-polish 361: Linked machine: короткий пароль из таблицы Masking не заменяется внутри обычных слов

Kind: pr · Epic: worfy-polish · Ticket: 361 · PR: - · Language: ru

## 1. Что было не так

Команда `curl -u a:b` записала пароль `b` в таблицу Masking, и Linked machine читала «‹PASSWORD_25›atch» вместо «batch». Секреты искались
подстрокой без нижней границы длины. То же было с обычными словами, которые однажды стояли на месте пароля.

- Требование: [Что происходит](../issues/361-masking-короткое-значение-не-заменяется-внутри-слов.md#что-происходит)

## 2. Где искать значение

Code: `src/main/agent/session/masking.ts:425-431` · key lines: 426, 428, 430

```ts
function reach(type: ValueType | undefined, spelling: string): 'nowhere' | 'whole word' | 'anywhere' {
  if (type !== undefined && type !== MANUAL_TYPE && VALUE_TYPES[type] === 'secrets') {
    const readsAsWord = spelling.length < MIN_LETTERS && LETTERS.test(spelling) && !CAPITAL_INSIDE.test(spelling)
    if (spelling.length < MIN_SECRET || readsAsWord) return 'nowhere'
  }
  return spelling.length < MIN_ANYWHERE ? 'whole word' : 'anywhere'
}
```

- Что делает: по типу и виду значения решает: не искать, искать целым словом или в любом месте.
- Почему здесь: файл назван в ticket-е; правила длины и «читается как слово» заданы там же.
- Без него: пароль `b` заменялся бы в каждом слове.
- Требование: [Что делаем](../issues/361-masking-короткое-значение-не-заменяется-внутри-слов.md#что-делаем)
- Риски и пробелы test-ов: пароль `password` в обычном предложении на Linked machine виден. Это названо в `docs/features/masking.md`.

## 3. Чтение таблицы

Code: `src/main/agent/session/masking.ts:534-546` · key lines: 541, 542

```ts
    for (const [placeholder, value] of Object.entries(this.table.snapshot().values)) {
      const type = parsePlaceholder(placeholder)?.type
      // The search keeps a message with its whitespace collapsed: a value over two lines is found that way there.
      for (const spelling of [value, collapsed(value)]) {
        if (spelling === '' || this.exact.has(spelling)) continue
        const where = reach(type, spelling)
        // Before `exact` takes it: the same word may be a value of another type, which is looked for.
        if (where === 'nowhere') continue
        this.exact.set(spelling, placeholder)
        const others = type === undefined ? null : otherSpellings(type, spelling)
        known.push({ spelling, placeholder, others, asItIs: others === null || spelling.includes('\u03a3'), whole: where === 'whole word' })
      }
    }
```

- Что делает: применяет правило к каждому значению сохранённой таблицы.
- Почему здесь: ticket просит, чтобы таблицы с коротким значением читались без правки файла.
- Без него: слово `orion`, записанное и паролем, и своим словом Проекта, пропускалось бы целиком: пароль занял бы его место в `exact`.
- Требование: [Что делаем](../issues/361-masking-короткое-значение-не-заменяется-внутри-слов.md#что-делаем)
- Риски и пробелы test-ов: две записи одного слова проверены для пары пароль и своё слово.

## 4. Замена целого слова

Code: `src/main/agent/session/masking.ts:572-591` · key lines: 574, 581

```ts
  private replaced(text: string, value: KnownValue): string {
    const { spelling, placeholder, others, whole } = value
    if (others === null && !whole) {
      // By the string itself: a piece masked by hand may be too long for a pattern. The odd parts are the placeholders.
      return text
        .split(PLACEHOLDER_PART)
        .map((part, at) => (at % 2 === 1 ? part : part.replaceAll(spelling, placeholder)))
        .join('')
    }
    const itself = whole ? wholeWord(literal(spelling)) : literal(spelling)
    value.pattern ??= new RegExp([PLACEHOLDER_PART.source, itself, ...(others === null ? [] : [others.pattern])].join('|'), 'gu')
    let kept: [number, number][] | undefined
    return text.replace(value.pattern, (found: string, already: string | undefined, start: number) => {
      if (already !== undefined) return found
      if (found === spelling) return placeholder
      kept ??= keptSpans(text, this.keep)
      if (kept.some(([from, to]) => from <= start && start + found.length <= to)) return found
      return this.exact.get(found) ?? placeholder
    })
  }
```

- Что делает: короткое значение ищет pattern-ом с проверкой соседних символов, длинное — строкой, как раньше.
- Почему здесь: здесь стояла замена подстроки, которую называет ticket.
- Без него: `ab12` портил бы `ab123`.
- Требование: [Что делаем](../issues/361-masking-короткое-значение-не-заменяется-внутри-слов.md#что-делаем)
- Риски и пробелы test-ов: `ab12`, приклеенный к букве, цифре или `_`, остаётся виден. Соседи проверены для значений со знаками на концах.

## 5. Конец inline code — не пароль

Code: `src/shared/masking/detectors.ts:73-78` · key lines: 73, 77

```ts
const CLOSING_BACKTICK = /^`+[.,:)]*$/

/** Not a reference to a value. A value where a reference only starts or stands inside (`$ecr3t!x`, `%40dm1n`) is a literal. */
function isLiteral(value: string): boolean {
  return !REFERENCE.test(value) && !CLOSING_BACKTICK.test(value)
}
```

- Что делает: не считает значением обратный апостроф, который закрывает код в тексте.
- Почему здесь: владелец увидел одиночный апостроф как ‹PASSWORD_26›; его записал detector.
- Без него: `` `mysql -p` `` снова записывал бы апостроф в таблицу паролем.
- Требование: [Что делаем](../issues/361-masking-короткое-значение-не-заменяется-внутри-слов.md#что-делаем)
- Риски и пробелы test-ов: пароль ровно из обратных апострофов и точек не найдётся.

## 6. Тип значения `--token`

Code: `src/shared/masking/detectors.ts:410-411` · key lines: 410

```ts
  optionValues('TOKEN', 'token'),
  optionValues('SECRET', 'secret|api-key|apikey'),
```

- Что делает: даёт значению `--token` тип `TOKEN`.
- Почему здесь: тип `SECRET` даёт и «Mask» вручную, а такие значения ищутся всегда.
- Без него: `test-а` после `--token test-а` заменялось бы в обычном тексте.
- Требование: [Что делаем](../issues/361-masking-короткое-значение-не-заменяется-внутри-слов.md#что-делаем)
- Риски и пробелы test-ов: значения `--secret` и `API_KEY=` остаются `SECRET` и ищутся целым словом.

## 7. Что сознательно не меняли

- `SECRET` от восьми символов ищется в любом месте: скрытое вручную `Nightjar` остаётся скрытым в `mcp__Nightjar`.
- Живые события: `client-events.ts` уже отдаёт текст целыми строками, поэтому символ после значения известен. Добавлен только test.
- Файл таблицы и нумерация placeholder-ов.

## 8. Как проверено

- Test-ы истории, живых событий, заголовков, поиска и detector-ов с `--repeats 9` — exit 0. Все файлы test-ов Masking — exit 0.
- 28 mutant-ов, все красные. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Чем скрыт пароль `b` в самой команде, если таблица его не ищет?
Ответ: detector-ами: они идут после таблицы и находят его на месте пароля. При выключенном Masking его не скроет ничто.
Строки: `src/main/agent/session/masking.ts:425-431`

### 2. Почему проверка «не искать» стоит до записи в `exact`?
Ответ: то же слово может быть в таблице и под другим типом, который искать нужно; запись заняла бы его место.
Строки: `src/main/agent/session/masking.ts:534-546`

### 3. Зачем менять тип у `--token`, если скрывается то же самое?
Ответ: `SECRET` не отличить от куска, скрытого вручную, а он ищется всегда.
Строки: `src/shared/masking/detectors.ts:410-411`

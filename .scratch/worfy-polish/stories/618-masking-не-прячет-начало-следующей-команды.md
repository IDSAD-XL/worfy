# Code story — worfy-polish 618: Masking не прячет начало следующей команды

Kind: pr · Epic: worfy-polish · Ticket: 618 · PR: - · Language: ru

## 1. Что было не так

Detectors читали значение без кавычек до пробела. В `DB_PASSWORD=Kq9x7Wz2;rm -rf $DIR/*` слово `rm` уходило во второй placeholder, и человек, у которого спрашивают разрешение, не видел, что запустится. То же с `&&`, `|`, `$(…)` и `<(…)`.

- Требование: [Что сейчас](../issues/618-masking-не-прячет-начало-следующей-команды.md#что-сейчас)

## 2. Одно правило применяется ко всему, что нашли detectors

Code: `src/shared/masking/detectors.ts:1296-1306` · key lines: 1299, 1300, 1304

```ts
export function withoutCommands<T extends Found>(text: string, found: readonly T[]): T[] {
  return found.flatMap((find): T[] => {
    const { start, end, type } = find
    if (VALUE_TYPES[type] !== 'secrets' || type === 'PRIVATE_KEY') return [find]
    const parts = valueParts(text, start, end)
    if (parts.length === 1 && parts[0]?.start === start && parts[0].end === end) return [find]
    return parts
      .filter((part) => !MARKS_ONLY.test(text.slice(part.start, part.end)))
      .map((part) => ({ ...find, start: part.start, end: part.end, ...(part.start > start && { rest: true as const }) }))
  })
}
```

- Что делает: берёт найденные секреты и оставляет от каждого только те куски, которые не запускаются. Кусок после подстановки помечен как остаток значения.
- Почему здесь: ticket называет detectors в `src/shared/masking/`. Правило стоит после них, а не в образце каждого, поэтому одинаково для `NAME=value`, `--password`, `curl -u`, `mysql -p` и остальных.
- Без него: слово команды уходит в placeholder, как до ticket-а.
- Требование: [Что делаем](../issues/618-masking-не-прячет-начало-следующей-команды.md#что-делаем)
- Риски и пробелы test-ов: на закрытые ключи, столбцы dump-а базы и блоки YAML правило не действует — их shell не читает.

## 3. Знак кончает значение, только когда за ним стоит команда

Code: `src/shared/masking/value-end.ts:242-245` · key lines: 244, 245

```ts
    else if (';&|<>'.includes(char)) {
      mark ??= i
      const ends = endsAt(text, i)
      if (ends !== 'nothing') return upTo(ends === 'all' ? mark : i)
```

- Что делает: на каждом знаке без кавычек спрашивает, стоит ли за ним команда или файл. Если да, видно всё начиная с первого знака в значении.
- Почему здесь: «Итог» ticket-а: пароли с такими знаками вставляют и без кавычек, поэтому в сомнении значение продолжается.
- Без него: либо `rm` скрыт, либо у пароля `Kq9x;7Wz2` открыта вторая половина.
- Требование: [Итог](../issues/618-masking-не-прячет-начало-следующей-команды.md#итог)
- Риски и пробелы test-ов: пароль без кавычек, конец которого читается как команда (`Kq9x&user`), показывает этот конец.

## 4. Что читается как команда

Code: `src/shared/masking/value-end.ts:84-91` · key lines: 87, 90

```ts
    if (!SETTING.test(word)) {
      // `[ -f x ]`, `. ./x`, `{ rm`
      if (/^[[.:{!]$/.test(word)) return matchesAt(text, SPACES, end)
      if (word.includes('@')) return false
      // `;NAME=Alice Smith` is a list of settings.
      if (settings > 0 && /^[A-Z]/.test(word)) return false
      return namesCommand(word) || namesCommand(word.replaceAll('\\', '')) || matchesAt(text, ARGUMENT, end)
    }
```

- Что делает: слово за знаком — команда, если оно похоже на имя программы, путь или переменную. Любое другое слово — тоже команда, если сразу за ним стоит опция, путь от корня или переменная.
- Почему здесь: brief ticket-а требует и скрывать в сомнении, и показывать слово, которое запустится; аргумент за словом снимает сомнение.
- Без него: `;Kq8x --go` остался бы скрыт, хотя это запуск программы.
- Требование: [Что получает человек](../issues/618-masking-не-прячет-начало-следующей-команды.md#что-получает-человек)
- Риски и пробелы test-ов: `;Kq8x target` скрыто — слово похоже на пароль, а `target` на аргумент команды не указывает.

## 5. Подстановка остаётся на виду, значение вокруг неё скрыто

Code: `src/shared/masking/value-end.ts:217-226` · key lines: 217, 224

```ts
    } else if (text[i + 1] === '(' && (char === '$' || (!inQuotes && '<>='.includes(char)))) {
      const closed = bracketsClose ? bracketEnd(text, i + 1, near, 0) : null
      bracketsClose = closed !== null
      if (closed === null) {
        if (/\s/.test(text[i + 2] ?? '') || isCommand(text, i + 2)) return upTo(i)
        i++
      } else {
        if (runsInside(text, i + 2, closed - 1)) leaveOut(i, closed)
        i = closed - 1
      }
```

- Что делает: находит закрывающую скобку и вынимает `$(…)` из значения. Значение читается дальше, поэтому кусок после подстановки тоже скрыт. В двойных кавычках действует только `$(`, а `<(` там обычный текст.
- Почему здесь: ticket требует оставить `$(…)` в двойных кавычках на виду.
- Без него: `rm` в `PASSWORD="abc123XYZ$(rm -rf .)"` спрятан вместе с паролем.
- Требование: [Что делаем](../issues/618-masking-не-прячет-начало-следующей-команды.md#что-делаем)
- Риски и пробелы test-ов: скобка ищется на той же строке и не дальше 500 знаков, чтобы время росло вместе с длиной текста, а не быстрее.

## 6. В каких кавычках стоит значение

Code: `src/shared/masking/value-end.ts:270-275` · key lines: 272, 273, 274

```ts
function quoteBefore(text: string, start: number): Quote {
  const before = text.slice(Math.max(0, start - 200), start)
  if (STRING_OF_DATA.test(before)) return "'"
  const quote = QUOTE_BEFORE.exec(before)?.[1] as Quote | undefined
  return quote ?? (PAIR_BEFORE.test(before) ? "'" : '')
}
```

- Что делает: смотрит на текст перед значением. Строка JSON и значение пары `name: value` считаются одинарными кавычками: в них ничего не запускается.
- Почему здесь: detectors отдают только место значения, без кавычек вокруг него.
- Без него: пароль `Kq9x7Wz2;rm` в одинарных кавычках показал бы `;rm`, а `password: X>sales` из YAML — `>sales`.
- Требование: [Что делаем](../issues/618-masking-не-прячет-начало-следующей-команды.md#что-делаем)
- Риски и пробелы test-ов: смотрит на 200 знаков назад.

## 7. Что сознательно не меняли

`src/main/agent/session/masking.ts` не менялся. В Session, таблица которой составлена раньше, остаток `;rm` уже лежит как значение и остаётся скрытым сразу за тем же паролем; это записано в «Итоге» и держит test. Masking запросов Terminal AI тоже прежний.

- Требование: [Итог](../issues/618-masking-не-прячет-начало-следующей-команды.md#итог)

## 8. Как проверено

- Все названные в ticket-е формы — в `test/unit/masking-value-end.test.ts`: 36 окончаний на 18 форм секрета. Без `withoutCommands` они красные.
- До и после сравнены на строках test-ов Masking, на 14 185 файлах репозитория и на 100 000 придуманных строк; числа и виды разницы — в «Итоге».
- e2e и приложение на телефоне не запускались.

- Требование: [Готово, когда](../issues/618-masking-не-прячет-начало-следующей-команды.md#готово-когда)

## Проверить себя

1. Почему `DB_PASSWORD=X;7Wz2` скрыто целиком, хотя shell запустил бы `7Wz2`?
   - Ответ: `7Wz2` не похоже на имя программы, и за ним нет аргумента. Это с той же вероятностью вторая половина пароля, вставленного без кавычек, а в сомнении значение скрыто.
   - Строки: `src/shared/masking/value-end.ts:90`
2. Почему в `X;Kq8;rm -rf .` видно и `;Kq8`, хотя само по себе оно было бы скрыто?
   - Ответ: `;rm` доказывает, что строку читает shell, а тогда и `Kq8` — слово, которое запустится. Поэтому видно всё с первого знака.
   - Строки: `src/shared/masking/value-end.ts:243-245`
3. Что произойдёт с `"password": "X$(rm)Y"` в файле JSON?
   - Ответ: значение скрыто целиком: строку JSON shell не читает, и `$(rm)` в ней не запускается.
   - Строки: `src/shared/masking/value-end.ts:272`

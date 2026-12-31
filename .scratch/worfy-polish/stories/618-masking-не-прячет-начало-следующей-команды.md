# Code story — worfy-polish 618: Masking не прячет начало следующей команды

Kind: pr · Epic: worfy-polish · Ticket: 618 · PR: #3718 · Language: ru

## 1. Что было не так

Detectors читали значение без кавычек до пробела. В `DB_PASSWORD=Kq9x7Wz2;rm -rf $DIR/*` слово `rm` уходило во второй placeholder, и человек, у которого спрашивают разрешение, не видел, что запустится. То же с `&&`, `|`, `$(…)` и `<(…)`.

- Требование: [Что сейчас](../issues/618-masking-не-прячет-начало-следующей-команды.md#что-сейчас)

## 2. Одно правило применяется ко всему, что нашли detectors

Code: `src/shared/masking/detectors.ts:1296-1306` · key lines: 1299, 1300, 1304

```ts
export function withoutCommands<T extends Found>(text: string, found: readonly T[], knownAt?: KnownAt): T[] {
  return found.flatMap((find): T[] => {
    const { start, end, type } = find
    if (VALUE_TYPES[type] !== 'secrets' || type === 'PRIVATE_KEY') return [find]
    const parts = valueParts(text, start, end, knownAt)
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

Code: `src/shared/masking/value-end.ts:94-99` · key lines: 96, 97, 99

```ts
  if (!matchesAt(text, MARKS, at)) return false
  const start = MARKS.lastIndex
  if (!isCommand(text, start)) return false
  if (/[;&|]/.test(text.slice(at, start))) return true
  // Few commands stand right behind a bracket: `$(tool -p x1y2)rm x`, `x1y2(rm x)` in PowerShell. Without more of a line it may be a password.
  return matchesAt(text, WORD_WITH_MORE, start) && (text[at] === '(' || OPEN_BEFORE.test(text.slice(Math.max(0, at - LOOK), at)))
```

- Что делает: на каждом знаке без кавычек спрашивает, стоит ли за ним команда. Если да, значение кончается у этого знака; куски до него остаются скрытыми. Одной скобки мало: за ней нужна и команда, и продолжение строки.
- Почему здесь: «Итог» ticket-а: пароли с такими знаками вставляют и без кавычек, поэтому в сомнении значение продолжается.
- Без него: либо `rm` скрыт, либо у пароля `Kq9x;7Wz2` открыта вторая половина.
- Требование: [Итог](../issues/618-masking-не-прячет-начало-следующей-команды.md#итог)
- Риски и пробелы test-ов: пароль без кавычек, в котором за знаком случайно стоит имя команды (`Kq9x&curl`), показывает этот конец.

## 4. Верные признаки команды

Code: `src/shared/masking/value-end.ts:58-62` · key lines: 58, 62

```ts
  if (PATH.test(word) || VARIABLE.test(word)) return true
  // `rm${IFS}-rf`, and `rm\nls` in a string of JSON. `r\m` is `rm` for a shell.
  const names = [word.replace(/\$\{?IFS\b[^]*$|(?<=\w)\\+[nrt][^]*$/, ''), word.replaceAll('\\', '')]
  const goesOn = matchesAt(text, GOES_ON, end)
  return names.some((name) => isCommandName(name, goesOn)) || (goesOn && /^\$[a-z_]{3,}$/.test(word))
```

- Что делает: слово за знаком — команда, если это путь, переменная или имя из списка. Что стоит за незнакомым словом, не важно.
- Почему здесь: Masking не знает, читает ли текст shell. Первая версия принимала любое слово, похожее на имя, вторая — любое имя с опцией за ним. Но в `curl -u bob:x1y2&rain -X POST` опция принадлежит curl, и конец пароля был на виду.
- Без него: `;vault delete x` остался бы скрыт, хотя это запуск программы, или `&rain` из пароля был бы на виду.
- Требование: [Что получает человек](../issues/618-masking-не-прячет-начало-следующей-команды.md#что-получает-человек)
- Риски и пробелы test-ов: имя, которого нет в списке, `X;deploy --all`, скрыто, хотя запустится; его аргументы видны.

## 5. Список имён

Code: `src/shared/masking/command-names.ts:56-59` · key lines: 58

```ts
export function isCommandName(name: string, goesOn: boolean): boolean {
  const lower = name.toLowerCase()
  return SHORT.has(name) || NAMES.has(lower) || (goesOn && (WORDS.has(lower) || SHORT.has(lower))) || FORMS.some((form) => form.test(name))
}
```

- Что делает: различает имена, которых не бывает в паролях (`curl`, `rmdir`), и имена, которые ещё и обычные слова (`date`, `make`). Вторым нужно продолжение строки.
- Почему здесь: список отдельно от правила, чтобы новое имя добавлялось одной правкой.
- Без него: пароль из слов, `summer&date&2024`, показал бы `&date&2024`.
- Требование: [Итог](../issues/618-masking-не-прячет-начало-следующей-команды.md#итог)
- Риски и пробелы test-ов: `X|sort` и `X;make` без продолжения скрыты.

## 6. Подстановка остаётся на виду, значение вокруг неё скрыто

Code: `src/shared/masking/value-end.ts:204-213` · key lines: 204, 208, 211

```ts
    } else if (text[i + 1] === '(' && (char === '$' || (!inQuotes && '<>'.includes(char)))) {
      const closed = bracketsClose ? bracketEnd(text, i + 1, near, 0) : null
      bracketsClose = closed !== null
      if (closed === null) {
        if (isCommand(text, matchesAt(text, SPACES, i + 2) ? SPACES.lastIndex : i + 2) && !isInUrl(text, i)) return upTo(i)
        i++
      } else {
        if (runsInside(text, i + 2, closed - 1) && !isInUrl(text, i)) leaveOut(i, closed)
        i = closed - 1
      }
```

- Что делает: находит закрывающую скобку и вынимает `$(…)` из значения, если внутри стоит команда. Значение читается дальше, поэтому кусок после подстановки тоже скрыт. В двойных кавычках действует только `$(`, а `<(` там обычный текст. Пароль URL до `@host` не режется и здесь.
- Почему здесь: ticket требует оставить `$(…)` в двойных кавычках на виду.
- Без него: `rm` в `PASSWORD="abc123XYZ$(rm -rf .)"` спрятан вместе с паролем.
- Требование: [Что делаем](../issues/618-masking-не-прячет-начало-следующей-команды.md#что-делаем)
- Риски и пробелы test-ов: скобка ищется на той же строке и не дальше 500 знаков, чтобы время росло вместе с длиной текста, а не быстрее.

## 7. В каких кавычках стоит значение

Code: `src/shared/masking/value-end.ts:244-249` · key lines: 246, 247, 248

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
- Без него: пароль `Kq9x7Wz2;rm` в одинарных кавычках показал бы `;rm`.
- Требование: [Что делаем](../issues/618-masking-не-прячет-начало-следующей-команды.md#что-делаем)
- Риски и пробелы test-ов: двойные кавычки в файле TOML не отличить от shell-а, и `$(rm)` в них видно.

## 8. Известный пароль не режется

Code: `src/shared/masking/placeholders.ts:248-254` · key lines: 250, 251

```ts
  readonly knownAt = (text: string, at: number): number => {
    let known = 0
    for (const [length, values] of this.withMarks) {
      if (length > known && values.get(text.slice(at, at + length))?.some((placeholder) => !this.rests.has(placeholder)) && /^[.,:!?\u2026]{0,8}(?:$|[\s;&|<>()`'"$\\,}\]])/.test(text.slice(at + length, at + length + 9))) known = length
    }
    return known
  }
```

- Что делает: говорит, что на этом месте текста стоит пароль, который таблица Session уже знает целиком. Правило команд начинает читать после него. Пароли лежат по длине, поэтому время не растёт с их числом. За паролем может стоять конец предложения.
- Почему здесь: таблица знает пароль из текста с кавычками, а detectors видят только текущий текст.
- Без него: пароль `x1y2&rm`, скрытый в кавычках, в следующей строке без кавычек показал бы `&rm`.
- Требование: [Итог](../issues/618-masking-не-прячет-начало-следующей-команды.md#итог)
- Риски и пробелы test-ов: если в таблице есть пароль `X;rm`, то и команда `;rm` сразу за `X` останется скрытой.

## 9. Что сознательно не меняли

`src/main/agent/session/masking.ts` не менялся. В Session, таблица которой составлена раньше, остаток `;reboot` уже лежит как значение и остаётся скрытым сразу за тем же паролем; это записано в «Итоге» и держит test. Masking запросов Terminal AI тоже прежний.

- Требование: [Итог](../issues/618-masking-не-прячет-начало-следующей-команды.md#итог)

## 10. Как проверено

- Все названные в ticket-е формы — в `test/unit/masking-value-end.test.ts`. Без `withoutCommands` они красные.
- Там же test на случайные пароли без кавычек в десяти формах, в том числе с опцией, путём или переменной за паролем: не больше 2 из 1000 показывают шесть знаков и больше. Две первые версии правила на нём красные.
- До и после сравнены на строках test-ов Masking, на 14 186 файлах репозитория и на 100 000 придуманных строк; числа и виды разницы — в «Итоге».
- e2e и приложение на телефоне не запускались.

- Требование: [Готово, когда](../issues/618-masking-не-прячет-начало-следующей-команды.md#готово-когда)

## Проверить себя

1. Почему в `DB_PASSWORD=X;deploy --all` слово `deploy` скрыто, хотя shell его запустил бы?
   - Ответ: `deploy` нет в списке имён, а опция за ним может принадлежать команде перед паролем. Это с той же вероятностью вторая половина пароля, вставленного без кавычек, а в сомнении значение скрыто.
   - Строки: `src/shared/masking/value-end.ts:62`
2. Почему в `X;Kq8;rm -rf .` видно только `;rm -rf .`, а `;Kq8` скрыто?
   - Ответ: значение кончается у того знака, за которым стоит команда. `Kq8` само верного признака не имеет и может быть куском пароля.
   - Строки: `src/shared/masking/value-end.ts:96-97`
3. Что произойдёт с `"password": "X$(rm)Y"` в файле JSON?
   - Ответ: значение скрыто целиком: строку JSON shell не читает, и `$(rm)` в ней не запускается.
   - Строки: `src/shared/masking/value-end.ts:246`

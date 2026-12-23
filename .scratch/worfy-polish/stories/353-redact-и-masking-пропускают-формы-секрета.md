# Code story — worfy-polish 353: Terminal AI и Masking: пропущенные формы секрета в командной строке

Kind: pr · Epic: worfy-polish · Ticket: 353 · PR: - · Language: ru

## 1. Что было не так

`redactSecrets` и Masking обещали скрыть пароль, но пропускали часть форм: URL без имени, `Authorization` с другой схемой, `curl -uadmin:…`,
пароль в кавычках после `-p` и `-u`. У значения с экранированным символом оставался виден хвост.

- Требование: [Что происходит](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-происходит)

## 2. Значение читается как слово shell-а

Code: `src/shared/masking/command-line.ts:89-106` · key lines: 94, 95, 104

```ts
    const dollar = text.startsWith("$'", at)
    const start = at + (dollar ? 2 : 1)
    const quote = text[start - 1]
    if (quote !== '"' && quote !== "'") break
    const spaceNext = start >= text.length || /\s/.test(text[start] ?? '')
    if (!dollar && (at > from ? wordEndsAt(text, start, kind) : spaceNext && kind === 'argument')) break
    const close = closingQuote(text, start, quote, dollar || quote === '"', kind !== 'argument')
    if (close === -1) {
      if (at > from) at = runEnd(text, at, NO_SPACE)
      else if (!spaceNext) {
        at = lineEnd(text, start)
        quoted = { open, start, end: at }
      }
      break
    }
    quoted = { open, start, end: close }
    at = close + 1
    if (wordEndsAt(text, at, kind)) break
```

- Что делает: собирает слово из кусков без кавычек, `"…"`, `'…'` и `$'…'`. Кавычка, после которой слова нет, закрывает внешнюю строку.
- Почему здесь: ticket просит держать правила, нужные обеим сторонам, в одном месте.
- Без него: регулярное выражение кончало значение на первой кавычке или на `&`, и хвост уходил модели.
- Требование: [Что делаем](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-делаем)
- Риски и пробелы test-ов: пароль, который начинается с пробела, в кавычках сразу после `-p` не скрыт: такая кавычка читается как закрывающая.

## 3. Credential или предложение

Code: `src/shared/masking/command-line.ts:283-292` · key lines: 286, 288, 289

```ts
    const alone = end === second
    const inner = text[second]
    if (alone && SCHEME.test(word) && (inner === '"' || inner === "'") && !wordEndsAt(text, second + 1, 'argument'))
      add(second + 1, closingQuote(text, second + 1, inner, inner === '"'), by)
    else if (!alone && (SCHEME.test(word) || SCHEME_FORM.test(word))) add(second, end, by)
    else {
      if (alone || glued || hasDigit(word)) add(from, first, by)
      const last = runEnd(text, end, SPACES)
      const lineEnds = last >= text.length || /[\r\n'"]/.test(text[last] ?? '')
      if (!alone && !glued && (hasDigit(text.slice(second, end)) || (/^[A-Z]/.test(word) && lineEnds))) add(second, end, 'guess')
```

- Что делает: после известной схемы берёт следующее слово; первое слово берёт, если оно одно, с цифрой или вплотную к двоеточию.
- Почему здесь: ticket требует скрыть `ApiKey <ключ>` и не трогать «Authorization: see the docs».
- Без него: либо ключ остаётся виден, либо портится обычный текст.
- Требование: [Что делаем](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-делаем)
- Риски и пробелы test-ов: вне `-H` ключ из одних букв после незнакомой схемы со строчной буквы остаётся виден.

## 4. Redaction скрывает всё за один проход

Code: `src/shared/terminal-ai/redact.ts:119-127` · key lines: 120

```ts
  // All of them read the same text: a value hidden first may hold the name that gives the next one away.
  return hide(result, [
    ...findUrlPasswords(result),
    ...findCredentials(result),
    ...valuesAfter(result, ASSIGNMENT, 'variable', (match) => isSecretName(match[1] ?? '')),
    ...valuesAfter(result, SECRET_OPTION, 'option'),
    ...findUserPasswords(result),
    ...findMysqlPasswords(result),
  ])
```

- Что делает: все правила читают один и тот же текст, пересечения сливаются.
- Почему здесь: файл назван в «Где в коде».
- Без него: первое правило могло заменить `--password` на `[redacted]`, и следующее уже не нашло бы пароль за ним.
- Требование: [Что делаем](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-делаем)
- Риски и пробелы test-ов: случай с `authorization:ApiKey --password …` закреплён test-ом.

## 5. Masking сохраняет своё правило уверенности

Code: `src/shared/masking/detectors.ts:285-293` · key lines: 287, 290

```ts
function findAuthorization(text: string): Found[] {
  return findCredentials(text).flatMap(({ start, end, by }): Found[] => {
    const inCode = by === 'header' ? -1 : text.slice(start, end).search(/[`,;]/)
    const last = inCode === -1 ? end : start + inCode
    const value = text.slice(start, Math.min(last, start + QUOTED_LIMIT))
    const masked = by !== 'guess' && value.length >= 8 && plausibleSecret(value, by === 'header') && hasDigit(value)
    return masked ? [{ start, end: last, type: 'TOKEN' }] : []
  })
}
```

- Что делает: догадки отбрасывает, от остального требует цифру и восемь символов.
- Почему здесь: Masking правит и текст с кодом; файл назван в «Где в коде».
- Без него: в `Authorization: see docs/adr/0058-terminal.md` скрылся бы путь.
- Требование: [Что делаем](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-делаем)
- Риски и пробелы test-ов: ключ из одних букв Masking не скрывает, как и раньше.

## 6. Время остаётся линейным

Code: `src/shared/masking/command-line.ts:172-173` · key lines: 173

```ts
      // A command word stepped over reads on from there itself: one reader for each stretch keeps the time linear.
      if (at - from > 1 && (words[next]?.index ?? text.length) < at && !/["']/.test(text.slice(from, at))) return
```

- Что делает: прекращает чтение команды, если внутри пройденного куска стоит другая команда: её прочтёт свой проход.
- Почему здесь: ticket требует линейного времени на длинной строке.
- Без него: на повторах `curl -u a: -u ` каждая команда читала бы строку до конца.
- Требование: [Что делаем](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-делаем)
- Риски и пробелы test-ов: test сравнивает время целого текста с временем его 16 частей и не зависит от скорости машины.

## 7. Что сознательно не меняли

- Значение, которое само не секрет (`--token $GH_TOKEN`), redaction скрывает с запасом; Masking такие ссылки оставляет.
- Masking не читает `ab"c d"` как одно слово и не скрывает значение переменной в незакрытой кавычке: рядом стоит код.

## 8. Как проверено

- Три файла test-ов redact и Masking с `--repeats 9` — exit 0; 53 файла затронутых модулей — exit 0.
- 14 mutant-ов, все красные. Сравнение со старым кодом на случайных строках: потерь на осмысленных строках не осталось.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему кавычка после пароля не всегда продолжает слово?
Ответ: команда сама может стоять в кавычках (`bash -c "…"`); тогда кавычка закрывает их, и следующая команда должна остаться видимой.
Строки: `src/shared/masking/command-line.ts:89-106`

### 2. Почему правила redaction не применяются по очереди?
Ответ: замена одного значения может стереть имя, по которому находится следующее.
Строки: `src/shared/terminal-ai/redact.ts:119-127`

### 3. Почему Masking отбрасывает догадки, а redaction нет?
Ответ: redaction ошибается в сторону скрытия, а Masking не должен портить код и обычный текст.
Строки: `src/shared/masking/detectors.ts:285-293`

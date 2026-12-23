# Code story — worfy-polish 353: Terminal AI и Masking: пропущенные формы секрета в командной строке

Kind: pr · Epic: worfy-polish · Ticket: 353 · PR: - · Language: ru

## 1. Что было не так

`redactSecrets` и Masking пропускали часть форм пароля: URL без имени, `Authorization` с другой схемой, `curl -uadmin:…`, пароль в кавычках
после `-p` и `-u`, хвост значения с экранированным символом. Первая версия этого PR читала слова shell-а сама и открывала пароли, которые
main скрывал (команда curl внутри JSON). Она убрана.

- Требование: [Что происходит](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-происходит)

## 2. Узкие pattern-ы с границами

Code: `src/shared/masking/command-forms.ts:6-12` · key lines: 7, 10, 12

```ts
/** What opens a quoted password: a quote, escaped inside JSON or another string, not one that ends a string there. */
const OPEN = String.raw`(?:\\|\[redacted\])?["'](?![\s;&|),\]}:"'\\])`
const USER = String.raw`[^\s:'"]{1,128}:`
/** A password: up to the quote that closes the one before it or before its user (`"user:two words"`), else up to a space or a quote. */
const PASSWORD = String.raw`(?!\\?["'])(?:(?<=[^\\\]]"(?:${USER})?)(?:\\.|[^"\\\n]){1,512}(?=")|(?<=[^\\\]]'(?:${USER})?)[^'\n]{1,512}(?=')|(?<=[\\\]]["'](?:${USER})?)[^"'\\\n]{1,512}(?=\\["'])|[^\s'"]{1,512})`
/** The arguments before an option. A `;`, `&` or `|` in quotes does not end the command. */
const ARGUMENTS = String.raw`(?:[^\n;&|"']{0,200}(?:"[^"\n]{0,500}"|'[^'\n]{0,500}')){0,6}?[^\n;&|"']{0,200}?\s`
```

- Что делает: описывает открывающую кавычку пароля, сам пароль и аргументы перед опцией.
- Почему здесь: ticket просит узкие pattern-ы, общие для обеих сторон, с границей у каждого повтора.
- Без него: `;` внутри `-H "…; …"` обрывал бы команду, а кавычка в конце `bash -c "mysql -p"` читалась бы как начало пароля.
- Требование: [Что делаем](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-делаем)
- Риски и пробелы test-ов: пароль длиннее 512 символов или больше шести аргументов в кавычках перед опцией не найдены.

## 3. Redact добавляет их после правил main

Code: `src/shared/terminal-ai/redact.ts:136-140` · key lines: 136, 138

```ts
  result = hideTails(text, result)
  for (const pattern of [URL_WITHOUT_USER, CURL_PASSWORD, MYSQL_QUOTED_PASSWORD]) {
    result = result.replace(pattern, (...match) => match[0].slice(0, -(match.at(-1) as { value: string }).value.length) + REDACTED)
  }
  return result
```

- Что делает: берёт готовый результат main и заменяет в нём ещё часть текста.
- Почему здесь: порядок задан в ticket-е.
- Без него: правка раньше правил main могла бы стереть имя, по которому main находит следующий секрет.
- Требование: [Что делаем](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-делаем)
- Риски и пробелы test-ов: таблица с выводом main проверяет, что новое показывает не больше прежнего.

## 4. Хвост после экранирования

Code: `src/shared/terminal-ai/redact.ts:114-118` · key lines: 114, 117

```ts
    const tails = new Set([...text.matchAll(whole)].map(({ groups }) => `${groups?.name}=${groups?.tail}`))
    if (tails.size === 0) continue
    hidden = hidden.replace(new RegExp(String.raw`([A-Za-z_][A-Za-z0-9_]{0,127}=)\[redacted\]('?)(${tail})`, 'g'), (match, name: string, _quote: string, rest: string) =>
      tails.has(name + rest) ? name + REDACTED : match,
    )
```

- Что делает: скрывает остаток после `NAME=[redacted]`, только если в исходном тексте он стоял после экранирования.
- Почему здесь: после правил main `ab\&c` и `ab&c` выглядят одинаково, различает их только исходный текст.
- Без него: в `?token=abc&page=2` скрылся бы обычный параметр.
- Требование: [Что делаем](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-делаем)
- Риски и пробелы test-ов: если правило main уже изменило сам хвост, он остаётся таким, как на main.

## 5. Masking объединяет находки

Code: `src/shared/masking/detectors.ts:480-488` · key lines: 482, 485

```ts
function joinFinds(found: readonly Found[], more: readonly Found[]): Found[] {
  const joined: Found[] = []
  for (const find of [...found, ...more].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = joined.at(-1)
    if (!last || find.start >= last.end) joined.push({ ...find })
    else if (find.end > last.end) last.end = find.end
  }
  return joined
}
```

- Что делает: сливает пересекающиеся находки в одну.
- Почему здесь: раньше из двух пересекающихся находок поздняя отбрасывалась.
- Без него: `DB_PASSWORD=abcd\&c` осталось бы с открытым хвостом.
- Требование: [Что делаем](../issues/353-redact-и-masking-пропускают-формы-секрета.md#что-делаем)
- Риски и пробелы test-ов: находка, которая задевает placeholder прежнего сообщения, не берётся; это закреплено test-ом.

## 6. Что сознательно не меняли

- Правила и детекторы main, в том числе квадратичные правила redact.
- `mysql -port 3306` и «Authorization: see the docs» выглядят как на main.

## 7. Как проверено

- Таблица реалистичных текстов с выводом main как литералами и test-ы обеих сторон с `--repeats 9` — exit 0. 53 файла модулей — exit 0.
- 400 000 случайных строк против main: потерь нет. 22 mutant-а, все красные.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему новые pattern-ы не могут открыть то, что скрывал main?
Ответ: в redact они получают уже скрытый текст и только заменяют его части.
Строки: `src/shared/terminal-ai/redact.ts:136-140`

### 2. Зачем смотреть в исходный текст, если результат main уже есть?
Ответ: main съедает обратную косую черту, и экранированный `&` не отличить от разделителя параметров.
Строки: `src/shared/terminal-ai/redact.ts:114-118`

### 3. Почему в Masking нельзя просто добавить детекторы в конец списка?
Ответ: находка, которая пересекается с более ранней, отбрасывалась, и хвост пароля оставался виден.
Строки: `src/shared/masking/detectors.ts:480-488`

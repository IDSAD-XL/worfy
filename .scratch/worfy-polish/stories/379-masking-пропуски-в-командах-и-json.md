# Code story — worfy-polish 379: Masking видит пароль в curl, в diff и в дважды экранированном JSON

Kind: pr · Epic: worfy-polish · Ticket: 379 · PR: - · Language: ru

## 1. Что было не так

Masking не видел пароль в `curl -U`, в строке diff-а `+curl -u …` и в экранированном JSON. Пароль из inline code он записывал в таблицу вместе
с обратной кавычкой, поэтому тот же пароль дальше по чату оставался виден.

- Требование: [Что происходит](../issues/379-masking-пропуски-в-командах-и-json.md#что-происходит)

## 2. Где начинается команда

Code: `src/shared/masking/command-forms.ts:13-19` · key lines: 13, 18

```ts
const NOT_BEFORE_COMMAND = String.raw`[^\s;&|("'${'`'}]`
/**
 * Where a command word may start: at the start of the text, after a space, `;`, `&`, `|`, `(`, a quote or a backtick, and
 * after the `+`, `-` or `++` of a line of a diff that stands there itself. Not in `my-curl`, `--curl` or `https://x.io/curl`.
 */
export const COMMAND_START = String.raw`(?:(?<!${NOT_BEFORE_COMMAND})|(?<=(?<!${NOT_BEFORE_COMMAND})(?:\+{1,2}|-)))`
const CURL = String.raw`${COMMAND_START}(?:[A-Za-z0-9_.~/-]{0,128}\/)?curl(?=\s)`
```

- Что делает: разрешает имени команды стоять после `+`, `++` или `-`, если сам знак стоит там, где может стоять команда.
- Почему здесь: файл лежит в папке, которую называет ticket; прежние правила `curl` обеих сторон теперь берут начало команды отсюда.
- Без него: `+curl -u bob:пароль` остался бы виден: перед `curl` ждали пробел, кавычку или знак shell-а.
- Требование: [Что происходит](../issues/379-masking-пропуски-в-командах-и-json.md#что-происходит)
- Риски и пробелы test-ов: `tool -curl -u 1000:1000` теперь теряет `1000`. Строка diff-а внутри JSON, где перевод строки записан как `\n`, не распознаётся.

## 3. Пароль proxy

Code: `src/shared/masking/command-forms.ts:25-30` · key lines: 28, 30

```ts
const curlPassword = (option: string): RegExp =>
  new RegExp(String.raw`${CURL}${ARGUMENTS}${option}(?:\\?["'])?${USER}(?:${OPEN})?(?<value>${PASSWORD})`, 'dg')
/** `curl -uuser:password`, `-su user:password`, `-u user:"password"`. */
export const CURL_PASSWORD = curlPassword(String.raw`${FLAGS}u[^\S\n]{0,8}`)
/** `curl -Uuser:password`, `-U user:password`, `--proxy-user user:password`. Apart from `-u`: one command may have both. */
export const CURL_PROXY_PASSWORD = curlPassword(String.raw`(?:${FLAGS}U[^\S\n]{0,8}|--proxy-user(?:=|[^\S\n]{1,8}))`)
```

- Что делает: строит два правила из одного шаблона: для `-u` и для `-U` с `--proxy-user`.
- Почему здесь: ticket просит исправление в самом правиле распознавания; оба пользователя правила, Masking и redact, читают этот файл.
- Без него: в команде с `-u` и `-U` одно общее правило нашло бы только первый пароль.
- Требование: [Что происходит](../issues/379-masking-пропуски-в-командах-и-json.md#что-происходит)
- Риски и пробелы test-ов: `curl --user "bob:два слова"` не распознан, как и раньше.

## 4. Значение в экранированном JSON

Code: `src/shared/masking/command-forms.ts:60-67` · key lines: 60, 62, 64

```ts
export const JSON_VALUES = [0, 1, 3, 7].map((slashes) => {
  const quote = String.raw`\\{${slashes}}"`
  const own = String.raw`\\{${2 * slashes + 2}}|\\{${2 * slashes + 1}}"|\\{${slashes + 1}}(?=[^\\"])`
  return new RegExp(
    String.raw`(?<!\\)${quote}(?<name>[A-Za-z_][A-Za-z0-9_.-]{0,127})${quote}[ \t]{0,8}:[ \t]{0,8}${quote}(?<value>(?:[^\\"\n]|${own}){1,8192})(?=${quote})`,
    'dg',
  )
})
```

- Что делает: для каждой глубины экранирования требует у имени и значения кавычки с одним числом backslash-ей и читает значение через его собственные кавычки.
- Почему здесь: ticket называет JSON, экранированный дважды; глубины 1 и 3 не распознавались так же.
- Без него: `\\\"token\\\":\\\"…\\\"` в выводе команды ушёл бы в модель как есть.
- Требование: [Что происходит](../issues/379-masking-пропуски-в-командах-и-json.md#что-происходит)
- Риски и пробелы test-ов: значение длиннее 8192 знаков этим правилом не читается; глубже трёх раз — тоже.

## 5. Где кончается пароль без кавычек

Code: `src/shared/masking/detectors.ts:130-151` · key lines: 140, 141, 143, 148

```ts
function bareEnds(text: string): BareEnd {
  const code = inlineCode(text)
  const endOf = (start: number, end: number): number => {
    // The last inline code that starts at `start` or before it.
    let [low, high] = [0, code.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((code[middle]?.from ?? 0) <= start) low = middle + 1
      else high = middle
    }
    const to = code[low - 1]?.to ?? -1
    if (to >= start) return Math.min(to, end)
    if (/["'\\`]/.test(text[end] ?? '') || /[{<]/.test(text.slice(start, end))) return end
    let last = end
    while (last > start && MARKS_AFTER_VALUE.includes(text[last - 1] ?? '')) last--
    return last
  }
  return (start, end) => {
    const last = endOf(start, end)
    return last > start && isLiteral(text.slice(start, last)) ? last : null
  }
}
```

- Что делает: находит inline code, в котором стоит пароль, и режет его по закрывающей кавычке; вне inline code отрезает знаки `|`, `}`, `>`, `…`, `/` в самом конце.
- Почему здесь: ticket называет `detectors.ts` местом этого пропуска.
- Без него: в таблице лежал бы пароль с обратной кавычкой, и `HistoryMasker` не нашёл бы его в обычном предложении.
- Требование: [Что происходит](../issues/379-masking-пропуски-в-командах-и-json.md#что-происходит)
- Риски и пробелы test-ов: последний знак пароля без кавычек, который сам кончается на такой знак, виден. Знак в середине ничего не режет.

## 6. Redact берёт те же правила

Code: `src/shared/terminal-ai/redact.ts:147-152` · key lines: 147, 150

```ts
  for (const pattern of [URL_WITHOUT_USER, CURL_PASSWORD, CURL_PROXY_PASSWORD, MYSQL_QUOTED_PASSWORD, ...JSON_VALUES]) {
    result = result.replace(pattern, (...match) => {
      const { name, value } = match.at(-1) as { name?: string; value: string }
      return name === undefined || isSecretName(name) ? match[0].slice(0, -value.length) + REDACTED : match[0]
    })
  }
```

- Что делает: применяет общие правила после своих; в JSON скрывает значение, только если имя говорит о секрете.
- Почему здесь: ticket называет `redact.ts`.
- Без него: Terminal AI отправил бы `curl -U bob:пароль` в модель.
- Требование: [Где в коде](../issues/379-masking-пропуски-в-командах-и-json.md#где-в-коде)
- Риски и пробелы test-ов: redact не отличает ссылку: `"token":"$TOKEN"` скрыто тоже, как и раньше у `TOKEN=`.

## 7. Что сознательно не меняли

- `curl -u bob:пароль|jq .` скрыт целиком: разрез по знаку в середине показал бы половину пароля с таким знаком.
- Таблицы прежних Session не правятся.
- В redact обратная кавычка после пароля по-прежнему скрыта вместе с ним: таблицы там нет.

## 8. Как проверено

- Изменённые test-файлы с `--repeats 9` — exit 0. 90 test-файлов, которые пользуются Masking и redact (один из них на Mac пропущен целиком), — exit 0.
- 51 test красный на прежних `detectors.ts` и `redact.ts`; 30 mutant-ов, все красные. `pnpm lint`, `pnpm typecheck` — exit 0.
- gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему `-U` — отдельное правило, а не ещё одна буква в правиле `-u`?
Ответ: правило берёт из команды одну находку. В `curl -u a:… -U b:…` второй пароль остался бы виден.
Строки: `src/shared/masking/command-forms.ts:25-30`

### 2. Почему знак `|` отрезается в конце пароля, но не в середине?
Ответ: в конце он обычно край таблицы или текста, и виден только он сам. В середине он может быть частью пароля, и разрез показал бы остаток.
Строки: `src/shared/masking/detectors.ts:130-151`

### 3. Что было бы, если бы значение в JSON кончалось на любой кавычке, сколько бы backslash-ей перед ней ни стояло?
Ответ: значение с кавычкой внутри оборвалось бы на ней, и хвост секрета остался бы виден.
Строки: `src/shared/masking/command-forms.ts:60-67`

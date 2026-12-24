# Code story — worfy-polish 373: Schedules: run на Codex тоже ждёт Allow перед любой записью на GitHub

Kind: pr · Epic: worfy-polish · Ticket: 373 · PR: - · Language: ru

## 1. Что было не так

На Claude Code любая запись run-а на GitHub ждёт Allow, а на Codex guard Harness-а останавливал только `git push` и `gh pr create`. Комментарий,
review или merge уходили сами. В самом правиле остались находки review тикета 369: длинный текст из `((` вешал main process, а три формы
GraphQL mutation проходили как чтение.

- Требование: [Что происходит](../issues/373-schedules-codex-запись-на-github-ждёт-allow.md#что-происходит)

## 2. Guard спрашивает правило приложения

Code: `harness/hooks/guard.mjs:172-179` · key lines: 176, 178

```js
if (bash && codex && process.env.WORFY_SCHEDULED_RUN === "1") {
    let found
    try {
        if (typeof payload.tool_input?.command !== "string") throw new Error("it is no text")
        found = (await import("../lib/scheduled-run-command.mjs")).scheduledCodexCommand(cmd, process.platform)
    } catch (e) {
        found = `a command that could not be read (${e?.message || e})`
    }
```

- Что делает: в run-е на Codex спрашивает собранный модуль про каждую shell-команду; сбой загрузки и нечитаемая команда становятся найденной записью.
- Почему здесь: ticket называет `harness/hooks/`; раздел стоит до остальных, чтобы они не потратили время hook-а раньше ответа.
- Без него: `gh pr comment` и пишущий `gh api` из run-а на Codex ушли бы сами.
- Требование: [Что делаем](../issues/373-schedules-codex-запись-на-github-ждёт-allow.md#что-делаем)
- Риски и пробелы test-ов: настоящий Codex не запускался; test запускает guard с тем входом, который Codex даёт hook-у.

## 3. Модуль собран из исходника

Code: `scripts/build-scheduled-rule.mjs:49-57` · key lines: 50, 54

```js
      // Only what the two functions use: the modules of the app they come from load others.
      rollupOptions: { input: ENTRY, treeshake: { moduleSideEffects: false }, output: { format: 'es' } },
    },
  })
  const [chunk, ...more] = (Array.isArray(result) ? result[0] : result).output
  if (chunk?.type !== 'chunk' || more.length > 0 || chunk.imports.length > 0 || chunk.dynamicImports.length > 0) {
    throw new Error(`the rule must be one module that imports nothing: ${JSON.stringify({ imports: chunk?.imports, files: more.length + 1 })}`)
  }
  return HEADER + chunk.code.replace(/\r\n/g, '\n')
```

- Что делает: собирает из `scheduledRunCommand` один файл без import-ов и отказывает, если что-то пришлось бы загружать.
- Почему здесь: Harness запускается простым node без сборки, а правило написано на TypeScript.
- Без него: понадобилась бы вторая копия разбора в 900 строк, и она разошлась бы на первой команде, которой нет в общем списке.
- Требование: [Что делаем](../issues/373-schedules-codex-запись-на-github-ждёт-allow.md#что-делаем)
- Риски и пробелы test-ов: после обновления vite текст файла может измениться без перемены правила; test тогда красный, script надо запустить ещё раз.

## 4. Скобки читаются один раз

Code: `src/main/agent/product-guard.ts:878-899` · key lines: 879, 891, 895

```ts
function closeParens(text: string, start: number, inside: number, closes: Closes): void {
  const open = [start]
  closes.set(start, null)
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === "'" || c === '"') {
      const end = text.indexOf(c, i + 1)
      if (end < 0) return
      i = end
    } else if (c === '$' && text[i + 1] === '(') i = arithmeticOrCommandEnd(text, i, inside, closes)
    else if (c === '(') {
      // Read before and never closed: neither is what is open here.
      if (closes.get(i) === null) return
      open.push(i)
      closes.set(i, null)
    } else if (c === ')') {
      closes.set(open.pop() ?? start, i)
      if (open.length === 0) return
    }
  }
}
```

- Что делает: за один проход запоминает, где закрывается каждая скобка; для следующего `((` ответ уже есть.
- Почему здесь: ticket называет `arithmeticEnd`. Он предлагал не вызывать её после того, как она дошла до конца текста; тогда апостроф в комментарии спрятал бы команду за следующим `$((1 << 2))`.
- Без него: 120 000 символов `((` читались 10,7 с, и main process стоял.
- Требование: [Что делаем](../issues/373-schedules-codex-запись-на-github-ждёт-allow.md#что-делаем)
- Риски и пробелы test-ов: предел времени в test-е — 500 мс с запасом на медленную машину.

## 5. Query, к которому shell что-то дописывает

Code: `src/main/agent/product-guard.ts:1078-1103` · key lines: 1079, 1086, 1097

```ts
function queryReads(text: string): boolean {
  if (/^\s*(query\b|\{)/.test(text) && !/\bmutation\b/.test(text) && !text.includes(UNKNOWN)) return true
  let depth = 0
  let head = ''
  let queries = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? ''
    if (c === '"') {
      const end = graphqlStringEnd(text, i)
      if (end === null) return false
      i = end
    } else if (c === '#') {
      for (; i + 1 < text.length && !'\n\r'.includes(text[i + 1] ?? ''); i++) if (text[i + 1] === UNKNOWN) return false
    } else {
      if (depth === 0 && c !== '}') head += c
      if ('{(['.includes(c)) depth++
      else if ('})]'.includes(c) && --depth < 0) return false
      if (c !== '}' || depth > 0) continue
      const [kind] = /^(query\b|fragment\b|\{)/.exec(head.replace(/^[\s,\uFEFF]+/, '')) ?? []
      if (kind === undefined || head.includes(UNKNOWN)) return false
      if (kind !== 'fragment') queries++
      head = ''
    }
  }
  return depth === 0 && head.trim() === '' && queries > 0
}
```

- Что делает: чтением считает документ, где все определения — query или fragment; неизвестный текст shell-а годится только как значение внутри скобок или строки.
- Почему здесь: функция уже решала, читает ли GraphQL; к ней добавлены настоящий конец block string и метка `UNKNOWN`.
- Без него: `'query { … }'$MORE` прошёл бы как чтение, хотя в `$MORE` может быть mutation.
- Требование: [Что делаем](../issues/373-schedules-codex-запись-на-github-ждёт-allow.md#что-делаем)
- Риски и пробелы test-ов: значение переменной внутри скобок не проверяется; переменная, которая сама закрывает скобки и начинает mutation, не видна.

## 6. Кавычки cmd

Code: `src/main/agent/product-guard.ts:566-579` · key lines: 573, 576, 577

```ts
  if (program === 'cmd') {
    const flag = args.findIndex((arg) => /^\/(?:\/|[a-z]\/)*[ck]$/i.test(arg))
    // cmd quotes with `"` alone, escapes with `^`, knows no `$`, and its `\` parts a path, as in PowerShell.
    const plain = (text: string): string => text.replace(/['`^]/g, '').replace(/\$/g, '`$')
    if (flag < 0) return { scripts: input.map(plain), language: 'powershell' }
    // A word with a space or an operator in it stood in quotes: `cmd /c git commit -m "a & b"`.
    const [first = '', ...rest] = args.slice(flag + 1)
    const quoted = (word: string): string => (/[\s&|<>()]/.test(word) ? `"${plain(word).replace(/"/g, '`"')}"` : plain(word))
    const after = rest.map((word) => ` ${/^(&&?|\|\|?)$/.test(word) ? word : quoted(word)}`).join('')
    // cmd drops the quotes of the first word (`cmd /c "a & b"`) unless it names a program with a space in its path.
    const scripts = [plain(first) + after]
    if (rest.length > 0 && quoted(first) !== plain(first)) scripts.push(quoted(first) + after)
    return { scripts, language: 'powershell' }
  }
```

- Что делает: слово с пробелом или оператором снова берёт в кавычки; первое слово читает и без них, как делает cmd.
- Почему здесь: ticket называет потерю кавычек при склейке слов.
- Без него: `cmd /c git commit -m "… & gh pr merge 1"` ждал бы Allow из-за текста commit-а.
- Требование: [Что делаем](../issues/373-schedules-codex-запись-на-github-ждёт-allow.md#что-делаем)
- Риски и пробелы test-ов: на настоящем cmd не проверено.

## 7. Что сознательно не меняли

Отказ на Codex остаётся отказом, а не ожиданием: `ask` от hook-а Codex не принимает. Script, который сам зовёт `gh`, программа в переменной и запись
через MCP server не видны ни у одного Vendor-а. Текст решения ADR-0118 не тронут, добавлен Amendment.

## 8. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9` на трёх изменённых test-файлах: exit 0.
- `bash harness/hooks/tests/guard-merge.test.sh` и ещё 11 shell-test-ов Harness-а: exit 0. Test-ы пользователей правила и списков файлов Harness-а, 143 файлов: exit 0.
- `pnpm typecheck` и `pnpm lint`: exit 0. 54 mutant-а красные, один равнозначен.
- Старое и новое чтение сравнены на 355 936 текстах репозитория.

## Проверить себя

### 1. Почему в репозитории лежит собранный файл, а не копия правила с общим списком команд?
Ответ: список команд держит только то, что в нём есть, а собранный файл сравнивается целиком: любая правка правила без новой сборки делает test красным.
Строки: `scripts/build-scheduled-rule.mjs:49-57`

### 2. Что получит run на Codex, если модуль правила не загрузился, и почему не «пропустить»?
Ответ: отказ на любую shell-команду. О команде тогда ничего не известно, а в Full access больше никто запись не остановит.
Строки: `harness/hooks/guard.mjs:172-179`

### 3. Почему `number: $PR` внутри query идёт без вопроса, а `$MORE` после него ждёт?
Ответ: внутри скобок неизвестный текст стоит на месте значения, а рядом с query он может быть целым определением, то есть mutation.
Строки: `src/main/agent/product-guard.ts:1078-1103`

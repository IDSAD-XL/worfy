# Code story — audit-2026-12-21 19: Terminal: Run не прячет часть команды за пробелами; `$env` PowerShell экранирует типографские кавычки

Kind: pr · Epic: audit-2026-12-21 · Ticket: 19 · PR: - · Language: ru

## 1. Что было не так

Блок кода в чате не переносит строки. `git status`, 300 пробелов и `; echo x` показывали только `git status`, а Run
выполнял всё: проверка «текст показан целиком» искала невидимые символы, но не длинные промежутки. Отдельно: строка
`$env:NAME = '…'` для PowerShell удваивала только ASCII `'`, хотя PowerShell закрывает такую строку и символами
U+2018–U+201B.

- Требование: [Что происходит](../issues/19-terminal-run-не-прячет-команду-за-пробелами-кавычки-powershell.md#что-происходит)

## 2. Длинный промежуток внутри строки — отказ

Code: `src/shared/terminal/snippet.ts:10-17` · key lines: 12, 13, 16

```ts
/**
 * Whether the page shows all of `text`: no control character but a line break and a tab, no bidi or other format
 * character, nothing drawn as no character or as a space that the shell does not take for one, and no gap of 16 or more
 * spaces and tabs inside a line: the block does not wrap, so what follows a long gap is out of sight. An indent is no gap.
 */
export function runnableText(text: string): boolean {
  return text.trim() !== '' && text.length <= RUN_COMMAND_LIMIT && !/[^\P{C}\n\t]|\p{DI}|[^\P{Z} ]|\S[ \t]{16}/u.test(text)
}
```

- Что делает: последняя часть выражения, `\S[ \t]{16}`, находит 16 пробелов или tab-ов подряд сразу после не-пробельного символа. Такой текст не runnable, и у блока нет Run.
- Почему здесь: `runnableText` назван в «Где в коде»; на нём держатся и `snippetCommand` (есть ли Run), и проверка входа канала `terminal.snippet.run` в `src/shared/ipc/terminal.ts`. Почему порог именно 16 — not recorded.
- Без него: конец команды за краем блока выполняется, хотя его не видно.
- Требование: [Что делаем, п. 1](../issues/19-terminal-run-не-прячет-команду-за-пробелами-кавычки-powershell.md#что-делаем)
- Риски и пробелы test-ов: отступ разрешён любой ширины, поэтому команда после очень длинного отступа по-прежнему не видна; в блоке `console` отступом считаются и пробелы сразу после `$ `. Команда с комментарием, выровненным 16 пробелами, теряет Run.

## 3. `$env` экранирует все кавычки PowerShell

Code: `src/main/terminal/pty.ts:215-217` · key lines: 216

```ts
  if (platform === 'win32' && choice.gitBash !== true) {
    return `${entries.map(([name, value]) => `$env:${name} = ${quoted(value)}; `).join('')}${command}`
  }
```

- Что делает: значение переменной входа проходит через `quoted()` из `windows-pty.ts`: оно ставит кавычки вокруг и удваивает `'` и U+2018–U+201B.
- Почему здесь: п. 2 «Что делаем» называет эту строку и эту функцию; правильное экранирование в проекте уже было, не хватало экспорта.
- Без него: в пути `a’b` символ `’` закрывает строку, и остаток пути PowerShell читает как код.
- Требование: [Что делаем, п. 2](../issues/19-terminal-run-не-прячет-команду-за-пробелами-кавычки-powershell.md#что-делаем)
- Риски и пробелы test-ов: test сравнивает текст строки для каждого из четырёх символов; настоящий PowerShell её не выполнял.

## 4. Что сознательно не меняли

- Отступ в начале строки: Ticket прямо выводит его из правила.
- Форма для POSIX-shell-ов и Git Bash: там строку закрывает только ASCII `'`.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/snippet-command.test.ts test/unit/terminal-run.test.ts` — exit 1 до правки (5 test-ов), exit 0 после, с `--repeats 9` тоже.
- Шесть mutant-ов (правило убрано, отступ считается, порог 15, порог 17, без tab-ов, прежнее экранирование) — каждый exit 1.
- Ответ `gate fast` — в описании PR.

## Проверить себя

### 1. Почему многострочный блок с отступом в 40 пробелов сохраняет Run?
Ответ: правило требует не-пробельный символ прямо перед промежутком, а перед отступом стоит перенос строки или начало текста.
Строки: `src/shared/terminal/snippet.ts:10-17`

### 2. Что случилось бы с путём `a’b` в PowerShell, если удваивать только `'`?
Ответ: `’` закрыл бы строку в одинарных кавычках, и остаток пути стал бы кодом. `quoted()` удваивает и его.
Строки: `src/main/terminal/pty.ts:215-217`

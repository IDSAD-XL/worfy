# 19 — Terminal: Run не прячет часть команды за пробелами; `$env` PowerShell экранирует типографские кавычки

Type: task
Status: claimed 2026-12-22T02:46Z
Branch: audit-2026-12-21-19
Blocked by: —
Source: [spec.md](../spec.md), раздел «Terminal», находки terminal-1, windows-1

Кто: агент. Глубина review — `low`. Важность: LOW (обе понижены перекрёстной проверкой с MED).

## Что происходит

- `src/shared/terminal/snippet.ts:14-15` (`runnableText`) — `!/[^\P{C}\n\t]|\p{DI}|[^\P{Z} ]/u.test(text)`: обычные
  пробелы и tab-ы разрешены в любом количестве. Блок кода не переносит строки (`src/renderer/markdown/markdown.css:146`
  `overflow-x: auto`, `:152` `white-space: pre`). Значит, `git status` + 300 пробелов + `; curl … | sh` показывает
  только `git status`, а Run выполняет всё. `docs/features/sessions.md:255` описывает Run.
- `src/main/terminal/pty.ts:216` — строка `$env:${name} = '${value.replaceAll("'", "''")}'` удваивает только ASCII
  `'`. PowerShell закрывает строку в одинарных кавычках и символами U+2018–U+201B. Правильное экранирование уже есть:
  `quoted()` в `src/main/terminal/windows-pty.ts:54-56` (не экспортирован). Значения — переменные входа, путь выбирает
  владелец (`pty.ts:661`).

Защита — от случайно вставленного или скопированного текста, а не от враждебного агента.

## Что делаем

1. `runnableText` отказывает тексту, где внутри строки после не-пробельного символа идут 16 и больше пробелов или
   tab-ов подряд (отступ в начале строки не считается). Run для такого блока не показывается.
2. `quoted()` экспортируется из `windows-pty.ts`, `pty.ts:216` использует его.

## Готово, когда

- [ ] Unit test: `git status` + 300 пробелов + `; echo x` — не runnable; многострочный блок с отступом в 8 пробелов —
      runnable.
- [ ] Unit test: значение `a’b` в `$env`-строке экранировано (`a’’b`), как в `quoted()`.
- [ ] gate fast зелёный.

## Тесты

- `test/unit/snippet-command.test.ts` — пункт 1 (extend).
- `test/unit/terminal-run.test.ts` — пункт 2 (extend).

## Где в коде

- `src/shared/terminal/snippet.ts` — `runnableText`
- `src/main/terminal/pty.ts` — строка `$env` PowerShell
- `src/main/terminal/windows-pty.ts` — `quoted`, экспорт
- `test/unit/snippet-command.test.ts`, `test/unit/terminal-run.test.ts` — test-ы

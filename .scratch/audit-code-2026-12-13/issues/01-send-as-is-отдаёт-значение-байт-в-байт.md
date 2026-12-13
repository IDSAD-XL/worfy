# 01 — «Send as is» отдаёт агенту и в preview значение байт в байт, со знаками `$` тоже

Type: task
Status: claimed 2026-12-13T00:17Z
Branch: audit-code-2026-12-13/01
Blocked by: —
Source: [spec.md](../spec.md), раздел «Находки», «Masking», находка correctness-integrations-1

Кто: агент. Глубина review — `medium`.

## Что делаем

На коммите аудита `47411d7e9` «Send as is» (человек открывает для агента значение, которое Masking заменил
placeholder-ом) портит значения со знаком `$`:

- `src/main/agent/session/masking.ts:116-123` — `revealIn` подставляет значение через
  `opened.replaceAll(placeholder, value)` (`:120`). Вторым аргументом идёт строка, и `String.prototype.replaceAll` читает
  в ней шаблоны замены: `$$` → `$`, `$&` → сам placeholder, `` $` `` и `$'` → текст до и после него. Пароль `pa$$w`
  уходит агенту как `pa$w`.
- `forDriver()` (`:466-470`) приходит к `revealIn` через `revealed()` (`:565-567`); `preview()` (`:513-516`) зовёт
  `revealIn` напрямую. Поэтому preview показывает человеку тот же испорченный текст, и расхождения не видно.

Что меняется: замена идёт функцией, `opened.replaceAll(placeholder, () => value)`; функция-заменитель шаблоны `$`
не читает. Другой `replaceAll` того же файла (`:369`, значение → placeholder) не трогаем: строка замены там —
placeholder вида `‹SECRET_1›`, в нём нет `$`.

Границы: меняется только `revealIn`. Таблица placeholder-ов, выбор таблицы (`maskedIn`) и строка про placeholder-ы
(`MODEL_LINE`) остаются как есть.

## Готово, когда

- [ ] Unit test в `test/unit/masking-input.test.ts`, раздел «Send as is»: значение `pa$$w$&rd` скрыто через Mask on a
      selection (`maskPiece`), его placeholder открыт через `reveal`; `forDriver()` и `preview()` содержат `pa$$w$&rd`
      байт в байт. До исправления test красный (exit 1, записано в PR), после — зелёный.
- [ ] Остальные test-ы `test/unit/masking-input.test.ts` и `test/contract/masking-send.test.ts` (там «Send as is»
      через Session, `:393`) зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/masking-input.test.ts` — критерий 1 (extend: раздел «Send as is», с `:106`), критерий 2
- `test/contract/masking-send.test.ts` — критерий 2 (без изменений)

## Где в коде

- `src/main/agent/session/masking.ts` — `revealIn` (`:116`, замена на `:120`), `forDriver()` (`:466`), `preview()` (`:513`), `revealed()` (`:565`).
- `test/unit/masking-input.test.ts` — test-ы «Mask on a selection» (`:78`) и «Send as is» (`:106`).

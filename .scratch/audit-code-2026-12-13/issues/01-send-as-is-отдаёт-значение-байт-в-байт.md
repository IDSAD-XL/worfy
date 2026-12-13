# 01 — «Send as is» отдаёт агенту и в preview значение байт в байт, со знаками `$` тоже

Type: task
Status: done 2026-12-13T00:56Z
PR: #2899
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts` exit 0 (exit 1 before the fix) · mac - · 93ed05f865ee7eec3c70b84d2b62bbb5b51f81ae
  - evidence: review pass · PR #2899 · - - · 4881fb2c1761cf0d8625a0c01ca162a3b14f3ede
- [ ] Остальные test-ы `test/unit/masking-input.test.ts` и `test/contract/masking-send.test.ts` (там «Send as is»
      через Session, `:393`) зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts test/unit/masking-history.test.ts test/contract/masking-send.test.ts test/contract/masking-link.test.ts test/contract/actions.test.ts test/contract/update-wave-boundary.test.ts` exit 0 · mac - · 93ed05f865ee7eec3c70b84d2b62bbb5b51f81ae
  - evidence: review pass · PR #2899 · - - · 4881fb2c1761cf0d8625a0c01ca162a3b14f3ede
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49045237424/job/150864272943 · ci - · 4881fb2c1761cf0d8625a0c01ca162a3b14f3ede

## Тесты

- `test/unit/masking-input.test.ts` — критерий 1 (extend: раздел «Send as is», с `:106`), критерий 2
- `test/contract/masking-send.test.ts` — критерий 2 (без изменений)

## Где в коде

- `src/main/agent/session/masking.ts` — `revealIn` (`:116`, замена на `:120`), `forDriver()` (`:466`), `preview()` (`:513`), `revealed()` (`:565`).
- `test/unit/masking-input.test.ts` — test-ы «Mask on a selection» (`:78`) и «Send as is» (`:106`).

## Итог

- `revealIn` подставляет значение функцией-заменителем: `opened.replaceAll(placeholder, () => value)`. Агент и preview
  получают значение байт в байт; таблица placeholder-ов, `maskedIn` и `MODEL_LINE` не тронуты.
- Новый test раздела «Send as is» берёт `pa$$w$&rd`: до исправления exit 1 (агенту уходило `login pa$w‹SECRET_1›rd now`),
  после — exit 0. Mutant «экранировать только `$$`» тоже красный.
- Остальные `replace`/`replaceAll` в `src/main/agent/session/masking.ts` и `src/shared/masking` проверены: строка замены
  там — литерал или placeholder `‹TYPE_N›`, в форме которого `$` нет. Их не трогали.
- Feature page `docs/features/masking.md` говорит, что «Send as is» отдаёт модели значение; правка приводит код к
  этому, страница не меняется.

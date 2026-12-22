# 261 — Одна таблица shell- и файловых инструментов вместо трёх копий

Type: chore
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: worfy-polish/261
Blocked by: 256
Source: max-review 2026-12-21 (Orchestrator) — вердикт по PR #3182 (worfy-polish 253), Noted (обе модели в линзе
simplification).

Кто: агент. Глубина review — `low`. Начинать после 256: он меняет `SHELL_TOOLS` driver-а Claude.

## Что происходит

- Таблица «инструмент → поле с путём файла» и набор shell-инструментов написаны три раза:
  - `src/main/vendors/claude/session.ts:113-115` — ключ "Always allow";
  - `src/main/agent/product-guard.ts:95-103` — guard Product Session;
  - `src/main/agent/memory-guard.ts:52-60` — guard памяти.
- Поиск в них разный: guards пишут `Object.hasOwn(FILE_TOOLS, tool)` (`product-guard.ts:144`, `memory-guard.ts:77`),
  driver — `FILE_TOOLS[toolName]` (`src/main/vendors/claude/session.ts:138`), и для имени вроде `constructor` или
  `toString` получает функцию из prototype, а не `undefined`.
- Новый инструмент (как Monitor в 256) надо не забыть внести в три места; забытое место молча пропускает его.

## Что делаем

1. Один модуль (например `src/main/agent/tool-targets.ts`) экспортирует таблицу файловых инструментов, набор
   shell-инструментов и функции поиска на `Object.hasOwn`; три места импортируют его.
2. Без изменения поведения: если после 256 Monitor стоит в таблице driver-а, а guards о нём не знают, общий модуль
   держит это различие явно (например, отдельный набор «запускает shell по `command`» для guards), пока оркестратор не
   решит, должны ли guards судить Monitor (это вне ticket-а, см. «Вне ticket-а» в 256).
3. Test-ы guard-ов и "Always allow" проходят без правки ожиданий.

## Готово, когда

- [ ] Таблицы определены в одном модуле; `grep` `FILE_TOOLS`/`SHELL_TOOLS` в `src/main` находит только его и импорты.
  - evidence: review pass · PR #3251 · - - · bcfa1313d6e3361519038f17886d8c18443cd601
- [ ] Test: поиск по имени `constructor` и `toString` не находит файлового инструмента.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/tool-targets.test.ts --repeats 9` exit 0 · mac - · fd4ca1e9db90c02a309452313b948ab068737f0c
- [ ] Test-ы guard-ов и "Always allow" — без правки ожиданий.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/unit/product-guard.test.ts test/unit/memory-guard.test.ts` exit 0 · mac - · fd4ca1e9db90c02a309452313b948ab068737f0c
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0 через gate fast; `node scripts/check-personal.mjs` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Тесты

- Новый unit test модуля таблиц (имена из prototype).
- `test/unit/claude-permission-options.test.ts` и test-ы обоих guard-ов (`test/unit/product-guard*.test.ts`,
  `test/unit/memory-guard*.test.ts`, найти по имени модуля) — без изменения ожиданий.

## Где в коде

- новый модуль таблиц в `src/main/agent/`
- `src/main/vendors/claude/session.ts`, `src/main/agent/product-guard.ts`, `src/main/agent/memory-guard.ts`
- unit test нового модуля

## Итог

Ветка `worfy-polish/261`. Таблица файловых инструментов и таблица shell-инструментов Claude Code теперь одни на всех —
`src/main/agent/tool-targets.ts`. Поведение не менялось, ожидания test-ов не правились.

- `fileToolField` — поле input-а с путём файла; `shellToolFields` — поля shell-инструмента, которые worfy знает
  ("Always allow"); `guardedShell` — как guard читает `command`: `bash` или `powershell`.
- Monitor стоит в таблице с `guardedAs: null`: "Always allow" его знает, guards не судят. Чтобы guards начали судить его
  (audit-2026-12-21/25), меняется это одно значение — сразу для Product guard, guard-а памяти и push guard.
- Четвёртая копия, `SHELLS` в `src/main/vendors/claude/push-guard.ts`, тоже ушла в модуль. Она искала по обычному объекту,
  и имя `constructor` давало функцию из prototype; теперь — `undefined`. Инструментов с таким именем нет.
- Место модуля: `src/main/vendors` уже импортирует из `src/main/agent`, а запрет для drivers — только `app-registry`
  (`test/contract/vendor-imports.test.ts`); новый модуль ничего не импортирует. Тип `Shell` переехал в него из
  `product-guard.ts`, иначе два файла импортировали бы друг друга.

**`grep` из первого пункта находит ещё один файл.** `src/main/agent/auto-approve/policy.ts` держит свой `FILE_TOOLS`: набор
без полей, с `fileChange` от Codex. Ticket его не называет, а его соседний набор команд не знает PowerShell, поэтому
общая таблица изменила бы поведение policy. Не тронут; причина записана в шапке модуля.

Gate fast локально не запускался: полный набор test-ов — CI.

# 01 — Короткий пароль и строка окружения `*_KEY` маскируются

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка S13-H1; раздел «Выжившие — MED», находка S13-M1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `2f3568507` детекторы Masking (`src/shared/masking/detectors.ts`) находят секреты в присваиваниях и
опциях командной строки. Masking — замена секретов и личных данных placeholder-ами (`‹PASSWORD_1›`) до того, как
текст уйдёт модели. Две проверки детекторов не держит ни один test.

1. `plausibleSecret` (`:94`) считает значение возможным секретом, только если в нём 4 знака или больше:
   `return value.length >= 4 && isLiteral(value) && …` (`:97`).

   Выживший mutant S13-H1: `value.length >= 4` → `value.length >= 8`. Все test-ы Masking остаются зелёными: самый
   короткий пароль в них — 9 знаков (`DB_PWD=Hunter42x`, `test/unit/masking-engine.test.ts:213`). С mutant-ом пароль
   из 4–7 знаков (`DB_PASSWORD=hunter2`) уходит модели как есть: человек думает, что Masking его спрятал.

2. `secretType` (`:226`) по имени решает, секрет ли значение. Любое имя `*_KEY` считается секретом только в строке
   окружения (`NAME=value`, без пробелов вокруг `=`, имя заглавными — `environment`, `:247`):
   `return environment && upper.endsWith('_KEY') ? 'SECRET' : null` (`:231`).

   Выживший mutant S13-M1: эта строка → `return null`. Ни в одном test-е нет строки окружения с таким `*_KEY`, который
   не API/ACCESS/PRIVATE… KEY (`:230`). С mutant-ом `ALGOLIA_KEY=…` уходит модели без маски, если значение не похоже
   ни на один известный формат ключа и не длинная hex-строка.

## Что делаем

Добавить test-ы в `test/unit/masking-engine.test.ts`, блок «Secrets in assignments and options» (`:75`; `secrets`,
`:76`; хелпер `mask`, `:9`). Значения — заведомо ненастоящие.

1. S13-H1: `mask('DB_PASSWORD=hunter2', secrets)` равно `'DB_PASSWORD=‹PASSWORD_1›'`; `mask('DB_PASSWORD=abcd', secrets)`
   равно `'DB_PASSWORD=‹PASSWORD_1›'` (граница — ровно 4 знака).
2. S13-M1: `mask('ALGOLIA_KEY=fake-algolia-value', secrets)` равно `'ALGOLIA_KEY=‹SECRET_1›'`; в коде то же имя
   строчными не секрет: `mask('cache_key = "fake-algolia-value"', secrets)` возвращает текст без изменений. Если
   какой-то другой детектор возьмёт это значение и test останется зелёным с mutant-ом, взять другое заведомо
   ненастоящее значение, которое ловит только `secretType`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test S13-H1 в `test/unit/masking-engine.test.ts`: с mutant-ом «`value.length >= 4` → `value.length >= 8`»
      (`src/shared/masking/detectors.ts:97`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts`), снимает mutant
      (`git checkout -- src/shared/masking/detectors.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts` with mutant S13-H1 (length >= 8) exit 1 (masks a password of four to seven characters red), without it exit 0 (114 passed) · mac - · d77e5aa7f404abad17843d395d19ee7f62ac7ecd
- [ ] Test S13-M1 там же: с mutant-ом «`return environment && upper.endsWith('_KEY') ? 'SECRET' : null` →
      `return null`» (`detectors.ts:231`) красный, без mutant-а — зелёный; оба exit code записаны так же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts` with mutant S13-M1 (return null) exit 1 (takes any *_KEY name as a secret in an environment line red), without it exit 0 (114 passed) · mac - · d77e5aa7f404abad17843d395d19ee7f62ac7ecd
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts` exit 0 (114 passed); the diff of the file only adds two it-blocks · mac - · d77e5aa7f404abad17843d395d19ee7f62ac7ecd
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/masking-engine.test.ts` — критерии 1 и 2 (extend: блок «Secrets in assignments and options», `:75`; test `*_PWD`, `:211`)

## Где в коде

- `src/shared/masking/detectors.ts` — `plausibleSecret` (`:94`, граница на `:97`), `secretType` (`:226`, `*_KEY` на `:231`), `environment` (`:247`).
- `src/shared/masking/engine.ts` — `maskText` (`:40`), через который test зовёт детекторы.
- `test/unit/masking-engine.test.ts` — `mask` (`:9`), блок «Secrets in assignments and options» (`:75`).

## Итог

- Два новых test-а в `test/unit/masking-engine.test.ts`, сразу после test-а `*_PWD`: «masks a password of four to
  seven characters» (`:216`, `DB_PASSWORD=hunter2` и граница `DB_PASSWORD=abcd`) и «takes any *_KEY name as a secret in
  an environment line, not in code» (`:222`, `ALGOLIA_KEY=fake-algolia-value` маскируется, `cache_key = "…"` — нет).
- Код верен и сейчас: правки в `src/shared/masking/detectors.ts` нет. Существующие test-ы не тронуты; файл — 114 passed.
- Mutant S13-H1 (`value.length >= 4` → `>= 8`, `detectors.ts:97`) — exit 1, красный только test коротких паролей.
  Mutant S13-M1 (`return null`, `detectors.ts:231`) — exit 1, красный только test `*_KEY`. Без mutant-а — exit 0.
- Ещё два mutant-а сверх Ticket-а, тоже красные (exit 1): `value.length > 4` (ловит значение `abcd`) и
  `environment &&` убрано на `:231` (ловит `cache_key` в коде).

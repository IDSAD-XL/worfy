# 07 — Login не проходит в имя компьютера и маскируется в тексте ошибки

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M5 и M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `a0102fac3` `harness/hooks/gate-failures.mjs` готовит записи о провалах gate, которые могут стать
публичными (комментарий к `checkComputerName`, `:381`).

- `scrub` (`:270`) убирает из текста ошибки личные данные машины. Login (`ctx.user`) заменяется на `<user>` как целое
  слово (`:281`), если `personalName` (`:260`) считает его именем человека: `name.length >= 3` и
  `harness/lib/privacy.cjs` находит его в `/home/<name>` (`:261`).
- `checkComputerName` (`:383`) отказывает имени компьютера, которое совпадает с login-ом или host-ом машины или в
  котором `privacy.cjs` что-то находит: `same` (`:388`) сравнивает без учёта регистра, проверка — `:391`.

Выжившие mutant-ы:

1. M5: убрано `same(user) ||` на `:391`. Имя компьютера, равное login-у (`jdoe`), принимается и уходит в записи,
   которые могут быть опубликованы.
2. M6: `name.length >= 3` → `name.length > 3` на `:261`. Login из трёх букв (`bob`) не маскируется и остаётся в тексте
   ошибки.

Test-ы остаются зелёными: в `test/unit/gate-failures-format.test.ts` login — `jdoe` (`USER`, `:50`), четыре буквы, а
имя компьютера проверяется только против host-а (`:240`–`:251`), не против login-а.

## Что делаем

Добавить test-ы в `test/unit/gate-failures-format.test.ts`, в блок `scrub` (`:119`), рядом с test-ом «replaces the
host name and the user name as words» (`:235`) и test-ами имени компьютера (`:240`–`:251`):

1. M5: `checkComputerName('jdoe', { user: 'jdoe' })` не `null`; `checkComputerName('JDoe', { user: 'jdoe' })` тоже
   не `null`.
2. M6: `scrub('x bob y', { user: 'bob' })` → `'x <user> y'`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение Harness: кроме `ci-ok`, должны быть зелёными CI job-ы Windows, включая harness-scripts; сам
`test/unit/gate-failures-format.test.ts` на Windows идёт в shard-ах full-suite. Если новому test-у нужна ветка по
платформе (darwin, win32), он подставляет платформу сам, а не зависит от runner-а.

## Готово, когда

- [ ] Test 1 в `test/unit/gate-failures-format.test.ts`: с mutant-ом M5 «убрать `same(user) ||`»
      (`harness/hooks/gate-failures.mjs:391`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/gate-failures-format.test.ts`), снимает
      mutant (`git checkout -- harness/hooks/gate-failures.mjs`) и записывает оба exit code как evidence.
  - evidence: test-run pass · M5 (same(user) removed at harness/hooks/gate-failures.mjs:391) applied: `node scripts/vitest-electron.mjs test/unit/gate-failures-format.test.ts` exit 1 (refuses the user name as a computer name fails); mutant removed: same command exit 0 · mac - · da80245ba0a71c0349d1573e8b54765a280e22c8
- [ ] Test 2 там же: с mutant-ом M6 «`name.length >= 3` → `name.length > 3`» (`:261`) он красный, без mutant-а —
      зелёный; оба exit code записаны как evidence тем же порядком.
  - evidence: test-run pass · M6 (name.length > 3 at harness/hooks/gate-failures.mjs:261) applied: `node scripts/vitest-electron.mjs test/unit/gate-failures-format.test.ts` exit 1 (replaces a user name of three letters as a word fails); mutant removed: same command exit 0 · mac - · da80245ba0a71c0349d1573e8b54765a280e22c8
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/gate-failures-format.test.ts` exit 0 (63 passed; the diff only adds two tests) · mac - · da80245ba0a71c0349d1573e8b54765a280e22c8
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/gate-failures-format.test.ts` — критерии 1–3 (extend: блок `scrub`, `:119`; рядом с `:235` и `:240`–`:251`)

## Где в коде

- `harness/hooks/gate-failures.mjs` — `personalName` (`:260`, порог `:261`), `scrub` (`:270`, замена login-а `:281`), `checkComputerName` (`:383`, `same` `:388`, проверка `:391`).
- `test/unit/gate-failures-format.test.ts` — `USER` (`:50`), блок `scrub` (`:119`), login и host как слова (`:235`), имя компьютера (`:240`–`:251`).

## Итог

- Два новых test-а в блоке `scrub` файла `test/unit/gate-failures-format.test.ts:240-247`, сразу после test-а «replaces
  the host name and the user name as words»: `scrub('x bob y', { user: 'bob' })` → `'x <user> y'`;
  `checkComputerName('jdoe', { user: 'jdoe' })` и `checkComputerName('JDoe', { user: 'jdoe' })` — не `null`.
- Код верен и сейчас: правки в `harness/hooks/gate-failures.mjs` нет. Существующие test-ы не тронуты; файл — 63 passed.
- Mutant M5 (убрано `same(user) ||`, `gate-failures.mjs:391`) — exit 1, красный только test «refuses the user name as
  a computer name, in any case». Mutant M6 (`name.length > 3`, `gate-failures.mjs:261`) — exit 1, красный только test
  «replaces a user name of three letters as a word». Без mutant-а — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. CI job Windows harness-scripts и `ci-ok` на head PR не ждал:
  их ждёт Orchestrator.

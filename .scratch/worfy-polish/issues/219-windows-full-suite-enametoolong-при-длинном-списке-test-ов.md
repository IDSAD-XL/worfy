# 219 — CI Windows: `spawn ENAMETOOLONG`, когда список затронутых test-ов почти весь набор

Type: bug
Status: claimed 2026-12-06T06:54Z
Branch: worfy-polish/219
Blocked by: —
Source: CI run 47618127555 PR #2729 (worfy-polish 218), 2026-12-06: все три шарда `windows (n/3) / full-suite` упали
до первого test-а с `Error: spawn ENAMETOOLONG`; land #2729 остановлен («not infra: no rerun»).

Кто: агент. Глубина review — `medium`.

## Что происходит

- `scripts/affected-tests.mjs` отдаёт CI job-у PR-а список test-файлов, которые затрагивает изменение; он приходит в
  `scripts/vitest-electron.mjs` через `WORFY_TEST_FILES`, и строки 43–44 кладут каждый файл в argv процесса Electron
  (`spawn(electron, [vitest, 'run', ...args])`, строка 78).
- PR #2729 меняет модули, которые импортирует почти весь проект (`src/main/agent/session.ts`,
  `src/main/vendors/driver.ts`): список стал почти всем набором (в репозитории около 1150 test-файлов). Командная
  строка процесса на Windows ограничена 32 767 символами — spawn отказывает до запуска vitest.
- Комментарий в `scripts/vitest-electron.mjs:38-42` считает, что имена всего набора занимают около 17 000 символов; это
  уже не так.
- Тот же сбой ждёт любой PR, который трогает широко импортируемый модуль. На Linux и macOS предел выше, там не падает.

## Что строить

1. Список файлов не идёт в командную строку целиком: либо файлы передаются vitest-у иначе (например, через
   конфигурацию или файл со списком, который читает `vitest.config.ts`), либо список длиннее безопасного предела
   превращается в «весь набор» (ответ ALL — надмножество, ничего не теряется). Выбор и предел — в «Итог».
2. Test, красный до правки: список из имён всего набора (или синтетический на 40 000 символов) не даёт argv длиннее
   предела Windows.
3. Комментарий в `scripts/vitest-electron.mjs` и `scripts/affected-tests.mjs` говорит, как теперь.

## Где в коде

- `scripts/vitest-electron.mjs` — argv процесса vitest (путь проверок: PR ждёт отметку `owner`, кнопка «Allow
  verification change»)
- `scripts/affected-tests.mjs` — ответ ALL для длинного списка (путь проверок, то же)
- `vitest.config.ts` — только если список передаётся через конфигурацию (путь проверок, то же)
- `test/contract/vitest-electron.test.ts`, `test/unit/affected-tests.test.ts` — новые случаи

## Готово, когда

- [ ] Test: список, равный всему набору, и синтетический на 40 000 символов не дают argv процесса длиннее 32 767
      символов; красный до правки.
- [ ] `windows (n/3) / full-suite` на PR, который затрагивает почти весь набор, запускает test-ы (не падает на spawn).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

# 219 — CI Windows: `spawn ENAMETOOLONG`, когда список затронутых test-ов почти весь набор

Type: bug
Status: blocked 2026-12-06T14:55Z
Blocked reason: item 2 waits for a pull request that touches nearly the whole suite: its windows full-suite job must run the tests instead of failing on spawn
Waits: agent
PR: #2731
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vitest-electron.test.ts` exit 0 (34 passed; before the fix exit 1, 3 failed) · mac - · 3895ba956c8300375dc976814cfa8873179ca6ea
  - evidence: review pass · PR #2731 · - - · 0efcb6b54dc7d7ac5df35ecbeffb3d5c711769a3
- [ ] `windows (n/3) / full-suite` на PR, который затрагивает почти весь набор, запускает test-ы (не падает на spawn).
  - evidence: review pass · PR #2731 · - - · 0efcb6b54dc7d7ac5df35ecbeffb3d5c711769a3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47621036209/job/145996711686 · ci - · 0efcb6b54dc7d7ac5df35ecbeffb3d5c711769a3

## Итог

Выбран вариант (b): список длиннее безопасного предела превращается в весь набор. Правка — только в
`scripts/vitest-electron.mjs` (`LIST_LIMIT = 16_000`, строки 51–59): если `WORFY_TEST_FILES`, соединённый
одиночными пробелами, длиннее 16 000 символов, список отбрасывается, в stderr идёт одна строка
`vitest-electron: WORFY_TEST_FILES names <N> files in <M> characters, …`, и vitest получает те же аргументы,
что и без списка. Весь набор — надмножество списка: `--shard` делит его так же, `WORFY_TEST_EXCLUDE` по-прежнему
читает `vitest.config.ts`. Список до 16 000 символов идёт в vitest как раньше (с `--passWithNoTests`), пустой
ничего не добавляет; `scripts/affected-tests.mjs` не менялся, поэтому PR без затронутых test-ов по-прежнему
получает `run=none` и не запускает ничего. Предел одинаков на всех системах: на Linux и macOS длинный список тоже
даёт весь набор, короткий — как раньше.

Почему не (a): чтобы vitest читал список из файла или конфигурации, `vitest.config.ts` пришлось бы менять
`include` четырёх проектов и следить, чтобы список не унаследовали вложенные запуски test-ов; (b) — одна ветка в
одном файле, и надмножество ничего не теряет. Цена (b): PR, который затрагивает больше ~16 000 символов имён
(примерно 400 файлов), гоняет весь набор, а не почти весь.

Замеры 2026-12-06: весь набор — 1147 файлов `test/unit` и `test/contract`, имена через пробел — 42 493 символа
(`git ls-files` по шаблонам `vitest.config.ts`). Упавший список PR #2729 — 879 файлов, 33 075 символов. Предел
16 000 оставляет путям electron и vitest и остальным аргументам половину из 32 767.

Test-ы — `test/contract/vitest-electron.test.ts:147` (список всего набора из `test/unit` и `test/contract`),
`:158` (синтетический список на 40 099 символов), `:167` (ровно 16 000 символов проходит, 16 001 — весь набор);
поддельный vitest печатает длину своей командной строки (`CMDLEN`), test-ы требуют меньше 32 767. До правки — 3
красных из 34, после — 34 зелёных. Мутанты (в своём дереве, с восстановлением из сохранённой копии): `>` → `>=`
— красный 1 test; предел 40 100 — красные 2; список добавляется и после строки в stderr — красные 3; предел по
числу файлов, а не символов, — красные 3.

Пункт 2 докажет первый PR, который затрагивает почти весь набор (например, повтор #2729 после merge этого);
пункт 3 — CI этого PR. Оба остаются открытыми.

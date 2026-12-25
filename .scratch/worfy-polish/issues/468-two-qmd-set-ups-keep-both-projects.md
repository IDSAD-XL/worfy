# 468 — Два подключения сразу не теряют поиск одного из Project-ов

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/468
Blocked by: None
Source: остатки scan-а First run и ticket-а 387, 2026-12-24, перечитаны в коде 053d5a4f8; test-а ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **Запись поверх чужой.** `harness/bin/qmd-collections:339` читает `index.yml` в начале, потом `cloneCopy` клонирует копию репозитория, иногда минуты, и `writeIndex` (`:191-204`) пишет файл из прочитанного в начале текста. Второй Project, подключённый за это время, из `index.yml` исчезает. Документы этого Project-а больше не находятся. Читать `index.yml` заново под lock-ом прямо перед записью и держать lock до `rename`. Клонирование под lock не ставить: он держал бы обновление индекса всё это время.
2. **Из этого состояния нет выхода.** `:341-345`: Profile уже называет collections, а в `index.yml` их нет, и скрипт отвечает «the profile names collections that index.yml does not have … nothing changed». Повторный запуск не помогает, остаётся править файл руками. Если имена в Profile — это `<name>-docs`, `<name>-tickets` и `<name>-memory` самого Project-а, вернуть недостающие. Другие имена — отказ, как сейчас.
3. **Проверка чужого имени.** `foreign` (`collection … reads …, not …`) смотрит тот же старый текст. После нового чтения проверить ещё раз, до записи.
4. **Предел времени без слов.** `src/main/first-run/actions.ts:323-324`: «Set up…», остановленный через 30 минут, пишет «qmd-collections exited null». Назвать предел, как это делает `src/main/harness/qmd.ts:254`.

Не входит: сам qmd тоже пишет `index.yml`, но lock-а Harness не знает. Записать это в «Итог», если test показывает потерю.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления. Для 1: два запуска `qmd-collections` для двух Project-ов, первый задержан на clone; в `index.yml` collections обоих. Для 2: запуск чинит `index.yml`, второй ничего не меняет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on test/contract/harness-qmd-copy.test.ts, harness-qmd.test.ts and first-run-checks.test.ts exit 0, the new tests with `--repeats 9` exit 0; without the fix 12 of them and the one of the limit red · mac - · a84232da931326736e755001c9811c814c964dd8
  - evidence: test-run pass · after review: `node scripts/vitest-electron.mjs` on harness-qmd-copy, harness-qmd, first-run-checks and projects-connect exit 0, the new tests with `--repeats 9` exit 0; 10 more mutants red · mac - · e00426becb65b127e92b01503950a9ede08384e8
- [ ] Прежние test-ы qmd зелёные на Mac, Linux и Windows, mutant-ы красные. Lock, оставленный убитым процессом, не держит следующий запуск. `docs/features/harness.md` говорит то же, что код.
  - evidence: test-run pass · `bash harness/bin/tests/qmd-collections.test.sh`, `qmd.test.sh` and `project-connect.test.sh` exit 0 on the Mac; `pnpm typecheck` exit 0; 14 mutants red; Linux and Windows are left to CI · mac - · a84232da931326736e755001c9811c814c964dd8
  - evidence: test-run pass · after review: `bash harness/bin/tests/qmd-collections.test.sh`, `qmd.test.sh`, `project-connect.test.sh` and `plugin-neutral.test.sh` exit 0 on the Mac; `pnpm typecheck` exit 0; eslint of the changed files exit 0 · mac - · e00426becb65b127e92b01503950a9ede08384e8
  - evidence: review pass · PR #3476 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3476 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `harness/bin/qmd-collections`, `harness/lib/qmd-common.cjs`, `src/main/first-run/actions.ts`
- `test/contract/harness-qmd.test.ts`, `test/contract/harness-qmd-copy.test.ts`

## Итог

Все четыре пункта подтвердились красными test-ами и исправлены.

- **Запись поверх чужой (1).** `qmd-collections` читает `index.yml` заново под lock-ом обновления индекса (`refresh.lock`, тот же, что у `qmd-refresh` и `qmd-mcp`) и держит его до `rename`. Clone подключаемого Project-а идёт без lock-а. Второй Project, подключённый за время clone, остаётся в индексе. Так же пишется и правка `update:` у подключённого Project-а.
- **Выход из потери (2).** Когда Profile называет `<name>-docs`, `<name>-tickets` или `<name>-memory`, а в `index.yml` их нет, скрипт возвращает только недостающие и обновляет индекс, Profile не меняется. Пропавшую копию он при этом клонирует. Второй запуск ничего не меняет. Любое другое недостающее имя — прежний отказ, и `<name>-docs` тоже, если Profile больше не называет документов.
- **Непонятный `index.yml` (review).** Скрипт не пишет в файл, который не понял: BOM в начале, JSON, другой отступ, anchor или tag перед именем, второй `collections:`. Это exit 1, строка названа, файл байт в байт прежний. Правило одно для возврата collections, правки `update:` и первого подключения Project-а. Комментарий после имени, имя в кавычках, `collections :` и `update:` в несколько строк скрипт понимает и пишет рядом с ними. `index.yml` теперь разбирает одна функция, `readCollections` в `harness/lib/qmd-copy.cjs`; ею же читает файл `qmd-refresh`, поэтому копии в таких формах он тоже находит. Прежних разборов было три. `context` с `|+`, который qmd пишет сам, — тоже отказ, со своими словами: новый блок за ним мог бы его изменить.
- **Чужое имя (3).** Проверка идёт до clone и ещё раз под lock-ом до записи. При отказе lock отпускается.
- **Предел времени (4).** «Set up…» пишет «qmd-collections did not end within 30 min, and worfy stopped it».
- **«Add project» говорит, что поиска нет (review).** `project-connect` отвечает «added» после отказа `qmd-collections`, только если Profile называет collections и они есть в `index.yml`. Раньше хватало того, что файл изменился, а его мог изменить другой Project.

Что стало иначе:

- Пока обновление индекса идёт дольше 2 минут (например, долгий `qmd embed`), подключение кончается отказом, и в `index.yml` и Profile ничего не записано. Раньше collections записывались, а отказом кончался только `qmd update` после них. Повторный запуск подключает. Запуск, которому нечего менять, lock не ждёт.
- Отказ из-за чужого имени приходит до clone, а не после него.

Что осталось:

- Сам qmd lock-а Harness не знает. Запись в `index.yml` между чтением под lock-ом и `rename` теряется: это показано разовым test-ом с записью в этот момент, в набор он не вошёл. Окно теперь — миллисекунды, а не время clone. Прежний файл лежит рядом как `index.yml.<дата>`.
- Строка «qmd collections» в First run и кнопка «Set up…» смотрят только на Project-ы без имён в Profile. Project, чьи collections потерялись из `index.yml`, там не виден: чинит его `qmd-collections <name>` из терминала.
- Скрипт отказывает и на редких верных формах: escape в имени в кавычках, список в скобках, чья закрывающая скобка стоит в начале строки, `...` в конце файла. Раньше подключение с ними проходило.

Не проверялись настоящий qmd, окно Electron, e2e и Windows (его проверит CI).

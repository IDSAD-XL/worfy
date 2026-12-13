# 05 — Results не читает Card и Product folder за ссылкой на другую машину

Type: task
Status: claimed 2026-12-13T12:18Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S23-M5 и S23-M6

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `171ecb27b` список Results (Card-ы, прототипы Product Session, скриншоты Evidence) собирает `ResultSources`
(`src/main/results/sources.ts`, `read` — `:196`). Две проверки в нём не дают читать то, что лежит за ссылкой на
другую машину (общая папка, сетевой диск), и обе никто не проверяет.

- Card-ы. `cards` (`:296`) берёт только Card-ы с `exists` (`:297`). CardStore ставит `exists: false`
  (`src/main/cards/store.ts:204`), когда папка Card-а — ссылка наружу или её нет. Выживший mutant S23-M5:
  `.filter((info) => info.exists)` убран. Card, чья папка — ссылка за пределы этой Machine, обходится `newestChange`
  через ссылку (чтение чужого диска) и попадает в Results.
- Product folder. `productPlace` (`:311`) отказывается от папки, путь к которой по `linkRefusal`
  (`src/main/product/topic.ts:80`) ведёт на другой хост (`:315`); тогда `listPrototypes` (`:320`) ничего не читает.
  Выживший mutant S23-M6: `|| (await linkRefusal(...)) !== null` убрано. Product folder, которая — ссылка на общую
  папку другой машины, читается (`readdir` через ссылку), и её прототипы попадают в Results.

Test-ы `test/contract/results-list.test.ts` берут настоящий CardStore и не внедряют `links` (`ResultSources`,
`:220`), поэтому ни Card с `exists: false`, ни ссылка на другой хост в них не встречаются.

## Что делаем

Добавить test-ы в `test/contract/results-list.test.ts`, блок «results.get» (`:265`), по образцу `:266`. Каждый test
строит свой `ResultSources` с теми же частями, что `beforeEach` (`:220`), и меняет одну часть; список — через
`read(PROJECT)` или через hub и `list` (`:147`).

1. S23-M5. `cards` — обёртка над CardStore, чей `list` отвечает для `c1` `exists: false`, хотя папка
   `cards/c1` на диске (её пишет `beforeEach`). В Results нет `card:c1`. С mutant-ом `card:c1` есть.
2. S23-M6. `links` (поле `ResultsParts`, `src/main/results/sources.ts:99`): `docs/product` — ссылка, `readlink`
   отвечает путём на другом хосте (UNC-путь `\\files\share\product`, который `walkLinks` считает другим хостом,
   `src/main/remote-links.ts:295`; образец внедрённых `links` — `test/contract/card-links.test.ts:84`). В Results нет
   ни одного id `prototype:`. С mutant-ом `prototype:parity/prototype-panel.html` есть.

Файл содержит test-ы watcher-а (`results.changed`), красные на Mac и без mutant-а (spec.md, «Заметки прогонов»).
Красный/зелёный с mutant-ом исполнитель проверяет запуском новых test-ов по имени (`-t`); остальные test-ы файла судит
CI.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/results-list.test.ts`: с mutant-ом «`.filter((info) => info.exists)` убран»
      (`src/main/results/sources.ts:297`) красный, без mutant-а — зелёный.
- [ ] Новый test там же: с mutant-ом «`|| (await linkRefusal(...)) !== null` убрано»
      (`src/main/results/sources.ts:315`) красный, без mutant-а — зелёный.
- [ ] Для каждого из двух mutant-ов исполнитель ставит его в своём worktree, запускает новые test-ы
      (`node scripts/vitest-electron.mjs test/contract/results-list.test.ts -t '<имя test-а>'`), снимает mutant
      (`git checkout -- src/main/results/sources.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/results-list.test.ts` — критерии 1 и 2 (extend: блок «results.get», `:265`; образец `:266`; части `ResultSources`, `:220`)

## Где в коде

- `src/main/results/sources.ts` — поле `links` (`:99`), `read` (`:196`), `cards` (`:296`, фильтр на `:297`), `productPlace` (`:311`, отказ на `:315`), `listPrototypes` (`:320`).
- `src/main/product/topic.ts` — `linkRefusal` (`:80`).
- `src/main/cards/store.ts` — `exists` (`:204`).
- `test/contract/results-list.test.ts` — `list` (`:147`), `byId` (`:153`), `ResultSources` (`:220`), test списка (`:266`).

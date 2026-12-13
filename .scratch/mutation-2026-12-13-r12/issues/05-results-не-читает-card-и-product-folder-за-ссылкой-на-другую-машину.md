# 05 — Results не читает Card и Product folder за ссылкой на другую машину

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-list.test.ts -t "leaves out a Card the Card store says is not there"` exit 0; with mutant S23-M5 (filter info.exists removed) exit 1 · mac - · b747de234f97d0c444e652f1af44ab82541b14d2
- [ ] Новый test там же: с mutant-ом «`|| (await linkRefusal(...)) !== null` убрано»
      (`src/main/results/sources.ts:315`) красный, без mutant-а — зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-list.test.ts -t "reads no prototype when the Product Session folder"` exit 0; with mutant S23-M6 (linkRefusal check removed) exit 1 · mac - · b747de234f97d0c444e652f1af44ab82541b14d2
- [ ] Для каждого из двух mutant-ов исполнитель ставит его в своём worktree, запускает новые test-ы
      (`node scripts/vitest-electron.mjs test/contract/results-list.test.ts -t '<имя test-а>'`), снимает mutant
      (`git checkout -- src/main/results/sources.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-list.test.ts -t <name>` S23-M5 applied exit 1, S23-M6 applied exit 1, both removed by git checkout exit 0 · mac - · b747de234f97d0c444e652f1af44ab82541b14d2
- [ ] Ни один существующий test не изменён.
  - evidence: commit pass · test(results): a Card not there and a Product folder behind a link to another host are no Results · - - · b747de234f97d0c444e652f1af44ab82541b14d2
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/results-list.test.ts` — критерии 1 и 2 (extend: блок «results.get», `:265`; образец `:266`; части `ResultSources`, `:220`)

## Где в коде

- `src/main/results/sources.ts` — поле `links` (`:99`), `read` (`:196`), `cards` (`:296`, фильтр на `:297`), `productPlace` (`:311`, отказ на `:315`), `listPrototypes` (`:320`).
- `src/main/product/topic.ts` — `linkRefusal` (`:80`).
- `src/main/cards/store.ts` — `exists` (`:204`).
- `test/contract/results-list.test.ts` — `list` (`:147`), `byId` (`:153`), `ResultSources` (`:220`), test списка (`:266`).

## Итог

Код не менялся: оба новых test-а зелёные на нынешнем коде, проверки `exists` и `linkRefusal` в
`src/main/results/sources.ts` уже делают своё.

- `test/contract/results-list.test.ts:312` — обёртка над настоящим CardStore отвечает для `c1` `exists: false`, папка
  `cards/c1` на диске. В Results нет `card:c1`. Mutant S23-M5 (фильтр `exists` убран) — exit 1, без него — exit 0.
- `test/contract/results-list.test.ts:332` — `docs/product` по внедрённым `links` — ссылка на `\\files\share\product`.
  В Results нет ни одного `prototype:`, `readlink` спрошен ровно о папке Product Session, о самой share ничего не
  спрошено. Mutant S23-M6 (проверка `linkRefusal` убрана) — exit 1, без него — exit 0.

Отступление от Ticket-а. Одних `links` мало: `walkLinks` (`src/main/remote-links.ts`) работает только при правилах путей
Windows (`paths.sep === '\\'`), на Mac и Linux он сразу отвечает «local» и `links` не спрашивает. Поэтому test даёт
`ResultSources` ещё и `paths` — функции путей этой машины с разделителем Windows. На Windows это ровно её правила; на
Mac и Linux файлы по-прежнему читаются с диска, а обход ссылок идёт по внедрённым `links`.

`beforeEach` теперь сохраняет части `ResultSources` в переменную `parts`, чтобы новый test собирал свои источники из
тех же частей, меняя одну. Существующие test-ы не менялись. Test-ы watcher-а (`results.changed`) в этом файле на Mac
красные и без изменений (spec.md, «Заметки прогонов»); их судит CI.

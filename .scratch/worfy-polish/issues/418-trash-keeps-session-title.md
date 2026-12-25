# 418 — Trash называет удалённую Session её именем, а не id

Type: task
Status: done 2026-12-25T02:30Z
PR: #3431
Branch: worfy-polish/418
Blocked by: 412
Source: review 407 и 412, 2026-12-25; прочитано в коде

Кто: агент. Глубина review — `low`.

## Что происходит

`titleOfNode` (`src/main/layout/trash.ts`) берёт имя из `data.text` или `data.title` Node-а. У Session Node этих полей нет, поэтому в Trash строка Session стоит под id. Две удалённые Session не отличить, и Restore жмут наугад. То же с Terminal, если его имя хранится не в Node.

## Что делаем

- При удалении main записывает в запись Trash имя, которое Session показывает на Canvas в этот момент (заданное человеком, иначе то, что видно в заголовке). Возьми место, откуда имя берёт сам Session Node; второго правила не заводи.
- Запись без этого поля (прежняя версия worfy) читается, как сейчас. Прежняя версия читает новую запись.
- Имени нет — слова вместо id: `Session` и время удаления уже видны; id остаётся в tooltip.
- Имя Session может содержать личное: оно остаётся в папке данных worfy, как и сам Layout, и уходит на Linked machine по тем же правилам, что имя Session на Canvas (Masking). Проверь это и назови место.
- Отказ отмены удаления (toast) называет Session тем же именем (`trashReason`, `src/renderer/canvas/history.ts`).

## Готово, когда

- [x] Test-ы: Session с именем и без, Terminal, прежняя запись, Linked machine; красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on trash, trash-popover, history, screen-channel and linked-read-only tests: exit 0; 11 of them red without the fix · mac - · 5f6a0af8862d5a46f116f3e16dd9e9e116a8e84f
- [x] Прежние test-ы Trash зелёные, mutant-ы красные. `docs/features` о Trash говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 140 test files of the Canvas, the Layout, the Trash and the link: exit 0; 21 mutants red, `pnpm lint` exit 0 · mac - · 5f6a0af8862d5a46f116f3e16dd9e9e116a8e84f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3421 · - - · 6ce7e47341a97bb638f1247312e54ac61168c605

## Где в коде

- `src/main/layout/trash.ts` — `titleOfNode`, `summaryOf`
- `src/shared/ipc/trash.ts` — `trashEntrySchema`
- `src/renderer/canvas/overlays/TrashPopover.tsx`

## Итог

- **Имя в Trash.** Окно посылает с `trash.put` имя, которое Session показывает на своём Node (`sessionName` в `src/renderer/canvas/useLayout.ts`, из него же складывается заголовок для toast-а), main кладёт его
  в `entry.json` полем `title`. Main берёт имя только для Session Node, первой непустой строкой и не длиннее 200 символов. Trash показывает его в строке и в tooltip-е.
- **Без имени.** «New session» и «Session 3f2a9c1e» в заголовке Node-а — не имя: первое общее, второе — id. Такая Session читается «Session without a title».
- **Toast отказа ⌘Z** называет Session именем из записи Trash, даже если после удаления её переименовали. Записи без имени (Linked machine с прежней версией worfy) — именем, которое Session носит сейчас.
- **Terminal.** Имени у него нет нигде: заголовок Node-а — слово «Terminal» и shell. Строка остаётся «Terminal without a title».
- **Прежняя и новая версии.** Запись без поля читается, как раньше. Прежняя версия читает новую запись и поле пропускает.
- **Masking.** Имя лежит в папке данных worfy рядом с Layout. Linked machine получает его через `shownTo` (`src/main/ipc/trash.ts`) в ответах `trash.list`, `trash.put` и `trash.restore`: по таблице самой Session и
  детекторам Project-а, как заголовок на Canvas. Имя, обрезанное до 200 символов, идёт туда без последнего слова: обрезанное значение Masking не узнаёт.
- **Где ticket ошибся.** «id остаётся в tooltip»: после 412 id там нет, и его test это держит («id человеку не показан ни в строке, ни в tooltip-е»). Оставлено решение 412.

Что стоит знать:

- Session, удалённая с экрана Linked machine, хранит имя таким, каким его видел тот экран: с placeholder-ами вместо Masked values. Trash на своей машине покажет его так же.
- Записи, сделанные до этой версии, имени не получат: «without a title», пока не истекут их 3 дня.

Проверено: 11 test-ов красные без исправления (Terminal и прежняя запись зелёные и без него: их поведение не менялось), изменённые файлы с `--repeats 9`, 140 файлов test-ов Canvas, Layout, Trash и связи, `pnpm typecheck`, `pnpm lint`, 21 mutant красный. Не проверялись окно Electron, две
настоящие машины и Windows. gate fast не запускался: полный run делает CI.

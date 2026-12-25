# 464 — Canvas, который не записался на диск, говорит об этом и записывается сам

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/464
Blocked by: None
Source: остаток scan-а Canvas от 2026-12-24, перечитан в коде 053d5a4f8; test-а ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **Отказ записи не виден.** `src/main/layout/store.ts:543-554` (`flush`): запись `layout.json` не прошла (диск полон, нет прав, файл занят), и причина уходит только в console. Операция к этому времени уже принята (`:460-461`), поэтому заметка показывает текст как сохранённый. Человек закрывает worfy и теряет текст заметок, новые Node-ы и расстановку. Показать toast с именем Project-а и причиной, без пути и имён channel-ов: один на Project, пока запись не прошла, а не на каждую правку.
2. **Повтора нет до следующей правки.** Там же: после отказа новая попытка идёт только вместе со следующей операцией. Место на диске появилось, человек ничего не трогает, и Layout остаётся в памяти. Повторять с растущей паузой, как конец run-а в Schedules (`WRITE_RETRY_MS` и `WRITE_RETRY_MAX_MS`, `src/main/schedules/run.ts:550-551`). Когда запись прошла, toast уходит или говорит, что Canvas сохранён.
3. **Удаление Project-а из списка.** `src/main/ipc/projects.ts:283-287` и `:557-561`: `flush` не прошёл, следом `forget` выбрасывает правки (`store.ts:572`, тоже только console). Папка Project-а остаётся, и вернувшийся Project открывается со старым Canvas. Удаление отказывает с причиной, пока Layout не записан; Project остаётся в списке.
4. **Выход.** `src/main/ipc/layout.ts:52`: `flushAll` на `will-quit` пробует один раз. На Windows файл бывает занят на мгновение: подождать его так же, как запись с `saveFirst` (`moveWhenFree`, `store.ts:451`). Выход и Update из-за этого не висят: ожидание ограничено.

Камеры Canvas (`src/main/layout/viewports.ts:125-136`) устроены так же, но теряется только положение вида: toast для них не нужен, повтор — если он выходит общим кодом.

## Готово, когда

- [x] Test-ы на пункты 1–4, красные без исправления: запись, которая отказывает и потом проходит; два Project-а, отказ у одного; удаление Project-а с незаписанным Layout.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 7 changed test files exit 0; without the change of src all 12 new tests of the Layout store are red · mac - · 778dc6ff21494dc32759b3dc787e11c192a595a1
- [x] Окно Linked machine не получает чужой toast, а в тексте нет пути. Прежние test-ы Layout зелёные, mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 151 test files of the touched modules exit 0; 20 mutants red, one of them a channel open to a Linked machine; `pnpm typecheck` exit 0 · mac - · 778dc6ff21494dc32759b3dc787e11c192a595a1
- [x] `docs/features/canvas.md` и `docs/features/storage-and-diagnostics.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/feature-docs-lag.test.ts` exit 0; canvas.md, storage-and-diagnostics.md and projects.md read against the code · mac - · 778dc6ff21494dc32759b3dc787e11c192a595a1
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3471 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/main/layout/store.ts`, `src/main/layout/viewports.ts`, `src/main/ipc/layout.ts`, `src/main/ipc/projects.ts`
- `src/shared/ipc/layout.ts` (событие для окна), `src/renderer/canvas/`
- `test/contract/layout-store.test.ts`

## Итог

- **Все четыре пункта подтверждены красными test-ами**: на коде до исправления 12 новых test-ов `layout-store.test.ts` красные. Часть из них краснеет уже на отсутствующем методе; сами правила держат mutant-ы.
- **Отказ виден.** `LayoutStore` сообщает об отказе записи один раз (`onSaving`), и снова, только если сменилась причина. Каждое окно этой Machine получает `layout.saving` и показывает error toast «The Canvas of … could not be saved: the disk is full. …» с именем Project-а, какой бы Project ни был открыт. Причина — слова по коду ошибки (`saveFailure`), а не текст ошибки: в нём путь. Окно, открытое позже, спрашивает `layout.unsaved`. Оба channel-а `local`: Linked machine их не получает.
- **Повтор.** `SaveRetry` (`src/main/layout/save-retry.ts`): 5 секунд, дальше пауза удваивается до 10 минут, как у конца run-а в Schedules. Правка по-прежнему пробует записать сразу и паузу не сдвигает. Запись прошла — тот же toast говорит «The Canvas of … is saved.» и уходит сам. Камеры повторяются тем же классом, без toast-а.
- **Удаление Project-а.** «Remove from list» и «Remove project…» отказывают с причиной, Project остаётся в списке. «Remove project…» проверяет запись до закрытия Session и ещё раз перед `project-connect --remove`. Выход есть и при полном диске: окно предлагает «Remove and lose the changes» и называет потерю (текст заметок, новые Node-ы, их места). Повторная попытка — «Try again» в окне «Remove project…».
- **Выход.** `flushAll` ждёт занятый файл на Windows через `moveWhenFree`, не дольше секунды на все Project-ы вместе (`QUIT_WAIT_MS`), и пробует каждый.

Что стоит знать:

- На Windows обычная запись, впервые встретившая занятый файл, тоже ждёт до полсекунды: иначе antivirus, который держит файл мгновение, давал бы ложный toast. Следующие попытки не ждут, main не стоит на каждой правке.
- Правка, сделанная, пока идёт `project-connect --remove`, и не записанная, оставляет Project в списке уже без Profile-а; отказ это говорит и отсылает к «Remove from list».
- Удаление Demo project не изменилось: его папка данных удаляется вместе с Canvas.
- Linked machine со старым worfy не знает `loseCanvas` и удаляет Project по-старому, без вопроса.

Проверено: 151 test-файл затронутых модулей; изменённые test-файлы с `--repeats 9`; `pnpm typecheck`; eslint изменённых файлов — всё exit 0. 20 mutant-ов красные; один сначала выжил (повтор после удаления Project-а), test дополнен.

После review (VERIFIED, четыре замечания low), ещё один commit:

- Не пишется и `projects.json`: оба удаления отказывают словами `saveFailure`, без пути («worfy could not write its list of Projects: …»), Project и его Canvas остаются. «Remove project…» узнаёт это последним и говорит, что Profile уже удалён. Окно обещает удаление, только пока список Project-ов пишется. Отказ в Sidebar теперь без имени channel-а.
- Секунда ожидания на выходе одна на весь выход: остаток хранит store, а `will-quit` приходит несколько раз.
- Test-ы: «Remove project…» с настоящим Layout store через handler-ы; отказ с префиксом «projects.remove failed: », как его шлёт main; повтор камер, снятый удачной записью. 12 mutant-ов красные, среди них все выжившие у reviewer-а.
- Проверено: 6 изменённых и соседних test-файлов с `--repeats 9`, `pnpm typecheck`, eslint изменённых файлов — exit 0.

Не проверено: окно приложения и вид окон на экране, e2e, настоящий полный диск, Windows (её проверит CI). Весь набор и gate fast по брифу не запускались.

# 318 — Linked machine: свежий список Project-ов после её перезапуска; ключи Changes различают Machine

Type: task
Status: done 2026-12-23T02:35Z
PR: #3309
Branch: worfy-polish/318
Blocked by: —
Source: чтение Linked machines на main `f936f05b8` агентом Orchestrator-а, 2026-12-23; test на первый пункт красный, второй найден чтением

Кто: агент. Глубина review — `low`.

## Что происходит

1. В боковой панели видны Project-ы другой Machine. worfy на ней перезапустили или обновили, Project там убрали или
   добавили. Панель показывает её «Online» со старым списком. `revision` живёт в памяти и после старта снова 0
   (`src/main/projects/store.ts`), а `acceptListOf` (`src/renderer/projects/useProjects.ts`) отбрасывает ответ с меньшим
   числом, пока счётчик не догонит прежний или окно не загрузится заново.
2. Один репозиторий лежит по одному пути на двух Mac: id Project-а одинаков. Ключи `sentLinesKey`
   (`src/renderer/changes/sent-lines.ts`) и `seenHeadsKey` (`src/renderer/changes/seen-heads.ts`) Machine не называют,
   поэтому комментарий, отправленный на одной, показан как отправленный и на другой.

## Что делаем

1. Первый ответ нового соединения (новая `version` в `followList`) принимается при любом `revision`; дальше правило прежнее.
   Событие, пришедшее раньше ответа на `projects.list`, не заменяется более старым ответом.
2. Ключи называют Machine, как камера Canvas (`src/main/layout/viewports.ts`). Сохранённое под прежним ключом остаётся видно на своей Machine.

## Готово, когда

- [ ] Test-ы на оба пункта, красные до правки; порядок «событие, затем ответ» проверен отдельно.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/use-projects.test.tsx test/unit/add-project-machine.test.tsx test/unit/changes-tray.test.tsx --repeats 9` exit 0 · mac - · 0dec22db32c272382c39920364de62e5848094ab
- [ ] «Add project» для Machine после её перезапуска показывает новый Project; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/add-project-machine.test.tsx` exit 0 · mac - · 0dec22db32c272382c39920364de62e5848094ab
- [ ] Mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <the test file>` over 10 mutants, each exit 1 · mac - · 0dec22db32c272382c39920364de62e5848094ab
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3305 · - - · 0d38a3bc8c7d061bb1c8b41159665a475eb8176b

## Где в коде

- `src/renderer/projects/useProjects.ts` — `acceptListOf`, `followList`
- `src/renderer/changes/sent-lines.ts`, `src/renderer/changes/seen-heads.ts`

## Итог

Оба пункта воспроизведены: на прежнем коде 7 новых test-ов красные.

- **Список Project-ов.** Первый список, услышанный в новом соединении, принимается при любом `revision`: это ответ на
  `projects.list` или событие, что пришло раньше. Дальше остаётся больший `revision`, поэтому более старый ответ событие не
  заменяет. Ответ или отказ на вызов, сделанный в прежнем соединении, не берётся: вызов узнаётся сам, а не по `version`,
  потому что Machine может пропасть и вернуться с той же `version`, пока main ещё не назвал новую.
- Список Machine самого окна (`acceptProjectsState`) живёт по прежнему правилу; test держит его и при возврате Linked machine.
- **Ключи Changes.** Оба ключа строит `src/renderer/changes/ticket-key.ts`: на этой Machine ключ прежний, в окне на Linked
  machine впереди стоит её id, как у камеры Canvas. `line-comments.tsx` не изменён.
- **Сохранённое раньше.** Прежний ключ не говорит, на какой Machine комментарий отправлен, поэтому он читается как ключ этой
  Machine, тоже как у камеры. Цена: комментарии, отправленные до этой версии в окне на Linked machine, там больше не
  показаны как отправленные; если тот же путь есть и здесь, они видны здесь, как и были. Сами сообщения не затронуты.
- Кроме «Где в коде» изменены `docs/features/projects.md` и `docs/features/changes.md`.

Mutant-ы, 10, все красные: первый список по прежнему правилу; любой список при любом `revision`; событие не считается первым;
поздний ответ принят; соединение узнаётся по `version`; поздний отказ принят; список окна принят при любом `revision`; ключ без
Machine; другой ключ у этой Machine; один ключ на все Linked machines.

Не проверено: две настоящие Machine; всё показано на test-ах renderer-а. gate fast не запускался: полный run делает CI.

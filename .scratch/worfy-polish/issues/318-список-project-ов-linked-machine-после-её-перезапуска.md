# 318 — Linked machine: свежий список Project-ов после её перезапуска; ключи Changes различают Machine

Type: task
Status: claimed 2026-12-23T01:57Z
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
- [ ] «Add project» для Machine после её перезапуска показывает новый Project; test.
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/projects/useProjects.ts` — `acceptListOf`, `followList`
- `src/renderer/changes/sent-lines.ts`, `src/renderer/changes/seen-heads.ts`

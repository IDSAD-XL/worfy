# 276 — Мелочи окна из review аудита: Continue в Needs you, Run у snippet-а, настройки после сбоя чтения

Type: task
Status: claimed 2026-12-22T13:35Z
Branch: worfy-polish/276
Blocked by: —
Source: review PR #3226, #3228, #3232 и #3227 (audit-2026-12-21/10, 19, 20 и 12), 2026-12-22. Начинать после их merge.

Кто: агент. Глубина review — `low`.

## Что происходит

- **Continue в Needs you** не находит Node, у которой ещё нет имени Session-а: поиск идёт по `sessionId`
  (`sessionNodeOf`, `src/renderer/project-panel/in-work-sources.ts`). Нужен id Node в самом вопросе.
- **Run у snippet-а** пропадает, когда в конце строки 16 и больше пробелов, хотя ничего не скрыто; tab считается одним
  знаком (`src/shared/terminal/snippet.ts`).
- **Настройки** (`src/main/settings/store.ts`): после чтения, которое снова удалось, окно не получает `changed` и может
  записать настройки по умолчанию поверх сохранённого вида.
- **`ticket evidence`**: нет теста отказа с `-n` и теста `screenshot fail` (`harness/bin/tests/ticket-evidence.test.sh`).

## Готово, когда

- [ ] Test: Continue открывает Node без имени Session-а.
- [ ] Test: пробелы в конце строки не убирают Run; настоящий скрытый хвост убирает; tab считается по ширине.
- [ ] Test: после удавшегося чтения окно получает настройки из файла, и запись не теряет сохранённое.
- [ ] Tests `ticket evidence`: отказ с `-n` ничего не пишет; `screenshot fail` по тем же правилам, что `pass`.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/project-panel/in-work-sources.ts`
- `src/shared/terminal/snippet.ts`
- `src/main/settings/store.ts`
- `harness/bin/tests/ticket-evidence.test.sh`

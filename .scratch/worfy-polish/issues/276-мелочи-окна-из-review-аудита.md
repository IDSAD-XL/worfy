# 276 — Мелочи окна из review аудита: Continue в Needs you, Run у snippet-а, настройки после сбоя чтения

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-resume.test.tsx --repeats 9` exit 0 · mac - · 68179c401744904352d1838c68b12ac34c6393ed
- [ ] Test: пробелы в конце строки не убирают Run; настоящий скрытый хвост убирает; tab считается по ширине.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/snippet-command.test.ts --repeats 9` exit 0 · mac - · 68179c401744904352d1838c68b12ac34c6393ed
- [ ] Test: после удавшегося чтения окно получает настройки из файла, и запись не теряет сохранённое.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-settings.test.ts` exit 0 · mac - · 68179c401744904352d1838c68b12ac34c6393ed
- [ ] Tests `ticket evidence`: отказ с `-n` ничего не пишет; `screenshot fail` по тем же правилам, что `pass`.
  - evidence: test-run pass · `bash harness/bin/tests/ticket-evidence.test.sh` exit 0 · mac - · 68179c401744904352d1838c68b12ac34c6393ed
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3274 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/renderer/project-panel/in-work-sources.ts`
- `src/shared/terminal/snippet.ts`
- `src/main/settings/store.ts`
- `harness/bin/tests/ticket-evidence.test.sh`

## Итог

- **Continue в Needs you.** Session, которую restart прервал до того, как Claude Code дал ей id, теперь находит свою Node:
  окно берёт её из view-ов main (`viewedNodeOf`, `src/renderer/session/node-sessions.ts`), где есть и id Node, и временный
  id Session-а. Поле в самом вопросе не понадобилось, `src/shared/asks/asks.ts` не менялся. Та же правка исправила имя
  Session-а в строке и Open Session.
- **Run у snippet-а.** Пробелы в конце строки больше не убирают Run. Промежуток внутри строки считается в колонках: tab
  ведёт к следующей колонке, кратной 8. Промежуток от 16 колонок с текстом после него по-прежнему убирает Run.
- **Настройки.** Первое удавшееся чтение после ответа с defaults рассылает `changed`, и все окна получают настройки из
  файла. Если файл перечитало само изменение (`set`), оно один раз отклоняется с просьбой повторить: окно собрало его
  поверх defaults, и целая раскладка кнопок затёрла бы сохранённую. Своего таймера у повторного чтения нет: файл читает
  следующий запрос настроек.
- **`ticket evidence`.** Добавлены tests отказа с `-n` (четыре случая) и `screenshot fail`. Команда уже вела себя верно,
  её код не менялся.

gate fast не запускался: полный прогон делает CI (`ci-ok`). В собранном приложении не проверялось.

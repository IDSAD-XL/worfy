# 03: Список результатов в main — время и происхождение

Type: task
Status: claimed 2026-12-04T20:10Z
Branch: worfy-results/03
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 03; «Решено советником» («Время результата», «Откуда результат»,
«Linked machine»); «Решения по реализации» («Модули» → общие чистые функции и список результатов в main, «Контракт
результата», «Права», «Скорость»); «Решения по test-ам», Seam 1 и Seam 2; истории 17, 21, 23; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Card-ы — файлы в папке данных Project-а (`src/main/cards/store.ts`); кто менял Card последним —
  `src/shared/cards/last-editor.ts`.
- Прототипы — `.html` в папках тем Product Session (`docs/product/<тема>/`, `src/main/product/topic.ts`).
- Скриншоты и клипы Evidence — строки Ticket-ов (`src/shared/workflow/evidence.ts`), прочитанные из commit-а main
  (`src/main/workflow/reader.ts`).
- Code stories — `src/main/stories/store.ts`; сделанные кнопкой — `src/main/stories/by-button.ts`.
- `git log` за временами занимает 0,07–0,3 с на этом репозитории (замер spec-а).
- Образец hub-а с каналом и contract test-ом — живое состояние Project-ов (`src/main/claude-home/pulse.ts`,
  `test/contract/project-pulse.test.ts`); бюджет main-потока ADR-0116 — `test/contract/main-thread-budget.test.ts`.

## Что строить

1. Общие чистые функции: что считается результатом, порядок (новейшие первыми), сборка скриншотов одного Ticket-а в
   одну плитку с «+N», светлая и тёмная тема — один скриншот.
2. Контракт результата: id; вид (Card, prototype, screenshot, clip, story); название; время; Ticket, PR, Session или
   тема; ключ картинки или причина, почему её нет; чем открывается.
3. Время по видам (ADR Ticket-а 01): Card — последнее изменение её файлов; прототип — время на диске, если файл
   отличается от main и такой версии в main не было, иначе commit, который принёс эту версию; скриншот, клип и Code
   story — commit, который добавил файл на main; Code story кнопкой — когда сохранена. `git log` — отдельным процессом,
   только когда main сдвинулся, а список кому-то нужен.
4. Происхождение: Card — Session, которая меняла её последней, и Epic или Ticket, к которому её привязали; прототип —
   тема; скриншот и клип — Ticket и его PR; Code story — PR и Ticket.
5. Список в main, один на worfy: по запросу окна, дальше по событиям — файлы Card-ов, папки тем, движение main-ветки,
   сохранённая Code story. Не чаще раза в секунду на Project; одинаковый ответ второй раз не отправляется.
6. Права: список — чтение с правом Project-а, окно Linked machine его видит. В репозиторий ничего не пишется.
7. Свой сценарий бюджета ADR-0116.

## Где в коде

- `src/shared/results/` (новая папка; имена — предложение) — чистые функции и контракт
- `src/main/results/` (новая папка), `src/shared/ipc/results.ts` (новый), `src/main/ipc/index.ts`
- `src/main/cards/store.ts`, `src/shared/cards/last-editor.ts`
- `src/main/product/topic.ts`
- `src/main/workflow/reader.ts`, `src/shared/workflow/evidence.ts`
- `src/main/stories/store.ts`, `src/main/stories/by-button.ts`
- `test/unit/results.test.ts` (новый), `test/contract/results-list.test.ts` (новый)
- `test/contract/main-thread-budget.test.ts`, `test/contract/perf/heavy-user.ts`

## Готово, когда

- [ ] Unit test-ы: что считается результатом, порядок, сборка скриншотов Ticket-а в одну плитку с «+N», одна картинка на
      две темы.
- [ ] Unit test-ы на время каждого вида, в том числе прототип, изменённый на диске, и прототип, совпавший с версией в
      main.
- [ ] Contract test: событие источника (файл Card-а, папка темы, движение main, сохранённая Code story) меняет список у
      окна; одинаковый список не отправляется; окно Linked machine видит список.
- [ ] Contract test: в репозиторий Project-а ничего не записано.
- [ ] Сценарий бюджета ADR-0116 для списка: p99 не больше 50 мс, ни одной остановки дольше 200 мс.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

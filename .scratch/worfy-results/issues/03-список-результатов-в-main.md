# 03: Список результатов в main — время и происхождение

Type: task
Status: done 2026-12-05T05:53Z
PR: #2625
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/results.test.ts` exit 0 · mac - · 4d9b288d037f7bba5c76abcd4cc64791000160f4
  - evidence: review pass · PR #2625 · - - · 6307c6c882294511bfe2e612920aa350c46f5dd6
- [ ] Unit test-ы на время каждого вида, в том числе прототип, изменённый на диске, и прототип, совпавший с версией в
      main.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/results.test.ts` exit 0 · mac - · 4d9b288d037f7bba5c76abcd4cc64791000160f4
  - evidence: review pass · PR #2625 · - - · 6307c6c882294511bfe2e612920aa350c46f5dd6
- [ ] Contract test: событие источника (файл Card-а, папка темы, движение main, сохранённая Code story) меняет список у
      окна; одинаковый список не отправляется; окно Linked machine видит список.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-list.test.ts` exit 0 · mac - · 4d9b288d037f7bba5c76abcd4cc64791000160f4
  - evidence: review pass · PR #2625 · - - · 6307c6c882294511bfe2e612920aa350c46f5dd6
- [ ] Contract test: в репозиторий Project-а ничего не записано.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-list.test.ts` exit 0 · mac - · 4d9b288d037f7bba5c76abcd4cc64791000160f4
  - evidence: review pass · PR #2625 · - - · 6307c6c882294511bfe2e612920aa350c46f5dd6
- [ ] Сценарий бюджета ADR-0116 для списка: p99 не больше 50 мс, ни одной остановки дольше 200 мс.
  - evidence: test-run pass · `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t results-list` exit 0 (p99 7.6 ms, max 9.5 ms) · mac - · 4d9b288d037f7bba5c76abcd4cc64791000160f4
  - evidence: review pass · PR #2625 · - - · 6307c6c882294511bfe2e612920aa350c46f5dd6
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47470625162/job/145533350381 · ci - · 6307c6c882294511bfe2e612920aa350c46f5dd6

## Итог

Список результатов в main, без окна: Results в панели — Ticket 05, файл Evidence из commit-а — Ticket 04.

- **Контракт** — `src/shared/results/result.ts`: id (`<вид>:<что называет>`), вид, название, время (ISO), происхождение
  (Session, Epic, Ticket, PR, тема), картинка или причина её нет (`story`, `not-taken`, `other-machine`), чем открывается
  (`card`, `file`, `evidence`, `story`, `saved-story`).
- **Чистые правила** — `src/shared/results/rules.ts`: что считается результатом, порядок (новейшие первыми, при равном
  времени — по id), плитки (`resultTiles`: скриншоты одного Ticket-а — одна плитка с `more`, Code story плиткой не
  бывает), две темы одного экрана — один скриншот (`-light`/`-dark` в имени файла; `path` — светлый, `darkPath` —
  тёмный), время каждого вида, список для окна Linked machine (`withoutImages`).
- **Время** — `src/main/results/times.ts`: два `git log` отдельными процессами — добавления файлов под корнем Ticket-ов и
  версии (blob) прототипов (pathspec без учёта регистра: `Board.HTML` тоже прототип); повторяются, только когда
  main-ветка на другом commit-е, чем при прошлом чтении. Blob прототипа на диске даёт `git hash-object` отдельным
  процессом (`hashPrototypes` в `src/main/results/sources.ts`): git переводит переносы строк по `core.autocrlf` и
  атрибутам, как при сравнении с commit-ом, — файл с CRLF на Windows остаётся версией main.
- **Card-ы** — `follow` сам запускает наблюдение Card store за Project-ом (`watch` в `src/main/cards/store.ts`):
  раньше оно начиналось только с чтения первой Card, и первая Card Project-а без Card-ов не была событием. На Windows
  папка Card-ов, которой ещё нет, ждётся на папке выше; первая Card пишется до того, как её папка наблюдается, и
  приходит только отчёт о самой папке, а он перечитывал лишь Card-ы, о которых спрашивали. Для Project-а, у которого
  вызван `watch`, отчёт о папке теперь читает и каждую Card в ней (`reportUnasked`; test в
  `test/unit/cards-watch.test.ts` на модели диска Windows).
- **Источники** — `src/main/results/sources.ts`; **hub** — `src/main/results/hub.ts`: не чаще раза в `gapMs` (1 с) на
  Project, одинаковый список не отправляется, последний подписчик уходит — Project больше не читается.
- **Каналы** — `results.get`, `results.close`, `results.changed`, все `project`/`read`
  (`src/shared/ipc/results.ts`, `src/main/ipc/results.ts`).
- `onStorySaved` в `src/main/stories/store.ts`: событие «story по кнопке сохранена».
- Сценарий бюджета `results-list` в `test/contract/main-thread-budget.test.ts` и Card-ы и прототипы в fixture
  `test/contract/perf/heavy-user.ts`. На Mac (под нагрузкой eval-а): p99 7,6 мс, самая долгая остановка 9,5 мс.
- Mutant-ы (7): обратный порядок, время прототипа без сверки blob-а, отправка без сравнения со старым списком, картинки
  окну Linked machine, плитки без группировки, кэш stories по кнопке не сбрасывается — красные сразу; ожидание `gapMs`
  убрано — выжил, добавлен unit test hub-а на fake timers, теперь красный.
- Второй круг (ревью PR #2625): шесть находок, у каждой test и mutant, каждый красный — первая Card Project-а без
  Card-ов; `core.autocrlf` с CRLF (`hash-object --no-filters`); `git log` только при движении main (кэш по commit-у
  выключен); опрос тем после `results.close` и ухода окна (`clearInterval` убран); Silent mode — время на диске, нет
  файла — нет результата, папка-ссылка из корня Ticket-ов — нет результата (проверка «внутри корня» убрана; ветка
  отвечает null); `\` и `:` в ref Evidence (отказ убран). Pathspec без `icase` — красный test `Board.HTML`.

Решено по ходу, где Ticket и spec молчат:

- Результат — только строка Evidence с `pass`: `fail` не считается сделанной работой.
- Название скриншота и клипа — название их Ticket-а: плитка «+N» стоит за Ticket, а не за отдельный файл.
- Прототип — `.html`/`.htm` прямо в папке темы, не в её подпапках; прототип берётся только с диска, из папки Project-а.
- Папки тем не наблюдаются watcher-ом: их список (имена, размеры, времена) опрашивается раз в 2 с, пока список кому-то
  нужен, — как опрашивается папка live Session-ов (`src/main/claude-home/pulse.ts`); файл читается заново, только когда
  изменились его размер или время.
- Время Card-а — самое новое mtime её файлов, без перехода по ссылкам, до 4 уровней и 1000 записей.
- Из main: файл, чьё добавление git не назвал, получает время прочитанного commit-а; из папки (Silent mode, корень
  Ticket-ов вне git) — время файла на диске, а файла нет на диске или он виден только через ссылку из корня Ticket-ов
  в другое место — нет и результата.
- `--first-parent` в `git log` не добавлен (находка low): время добавления файла Evidence в окне Ticket-а
  (`addedAt` в `src/main/workflow/main-ref.ts`) читается так же, без него; оба времени одного файла совпадают, а
  репозиторий вливает squash-ем.
- Происхождение Card-а — `lastEditor` и первая из `links` её Node-а на Canvas; изменение одних `links` (без файлов)
  список не пересобирает: Ticket называет только четыре события.
- Окну Linked machine — placeholder вместо любой картинки, в том числе Evidence (так решил Ticket 01); у Code story
  причина остаётся `story`.
- `results.close` добавлен, хотя Ticket его не называет: без него окно, переключившее Project, держало бы чтение прежнего
  до своего закрытия.
- Сценарий `results-list` не добавлен в `all-at-once`: Ticket просит свой сценарий.
- `test/unit/link-access.test.ts` вне следа Ticket-а: он перечисляет каждый канал `project`/`read`, два новых канала
  внесены туда.
- `evidenceFileOf` в `src/shared/workflow/evidence.ts` повторяет `evidencePathOf` окна
  (`src/renderer/canvas/nodes/evidence-files.ts`) и снимает обратные кавычки ref-а; окно на неё не переведено — файл
  вне следа.
- Feature pages не правились: поведение окна пока не изменилось.

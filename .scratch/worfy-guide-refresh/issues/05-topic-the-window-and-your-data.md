# 05 — Topic The window and your data: sidebar, footer, Settings, Diagnostics, утренняя сводка

Type: task
Status: done 2026-12-15T19:41Z
PR: #3101
Branch: worfy-guide-refresh/05
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `window`; находки `window-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `the-window-and-your-data` (`src/renderer/guide/topics/the-window-and-your-data/`) сверен с `app-shell.md` на
`8c6fc399`, с `notifications.md` на `9d967195`, со `storage-and-diagnostics.md` на `fc627df0`. С тех пор у страниц
50, 8 и 23 commit-а. `app-shell.md` выросла примерно со 100 до 950 строк.

**Что Topic говорит неверно.**

- `window-S1`. Summary: «the Command palette (⌘K), the menu, Settings»; схема: «Menu / Palette → Settings». Окно
  теперь — sidebar слева, toolbar над основной областью, footer внизу на всю ширину (`app-shell.md:7-11`).
- `window-S5`. `step4` знает только «a Session finished its turn or needs your answer, or a Ticket waits». Уведомления
  ещё о запросе разрешения, который run Autopilot отложил для владельца, о новом review request, о новом ответе в
  thread своего PR и о PR очереди gate, ждущем больше часа. Клик по уведомлению Ticket-а открывает вид Acceptance на
  этом Ticket-е, если он в очереди (`notifications.md:13-24`).

Три находки аудита отброшены: их строк нет в Topic-е (spec, «Сверка находок»).

**Чего в Topic-е нет (high).**

- `window-H1`. Settings — одно модальное окно, разделы в группах App, Agents, Workflow, Workspace
  (`app-shell.md:680-684`, таблица `:693-709`). Health check — кнопка rail с красной, жёлтой или серой точкой
  (`app-shell.md:86-98`).
- `window-H2`. Sidebar: rail, Project switcher, ширина 220–640 px, ⌘B прячет (`app-shell.md:24-60`, `:32`, `:54`).
  Семь View buttons — Canvas, Session, Pipeline, Runs, Pull requests, Acceptance, Schedules — в трёх зонах: toolbar,
  rail, footer (`app-shell.md:197-217`). Footer с version chip и его точкой (`app-shell.md:323-330`).
- `window-H3`. «Open worfy on» в Settings → General: Orchestrator или Canvas, вид, с которого стартует окно
  (`app-shell.md:13-14`, `project-panel.md:14`).

**Чего нет (med).**

- `window-M1`. Утренняя сводка: первый фокус окна за день показывает один toast со сводкой PR inbox и Open;
  переключатель в Settings → Pull requests (`notifications.md:47`, `:86`).
- `window-M2`. Settings → Diagnostics: `diagnostics/main-thread.log` (блоки main thread), `renderer-frames.log` (кадры
  от 100 ms), счёт по дням, CPU-профили (`storage-and-diagnostics.md:349-381`). Сейчас схема знает только «logs/: ended
  processes».
- `window-M3`. Новые папки и файлы data folder: `usage-index/`, `guard-log/`, `session-states/`, `diagnostics/`,
  `pr-inbox.json`, `live-sessions.json`, `pause.json` и другие (`storage-and-diagnostics.md:162-206`).
- `window-M4`. Сообщения функций в Health check: некоторые сбои меняют строку Health check сразу
  (`storage-and-diagnostics.md:60`).

**Схема.** `window-SC`: у окна нужны блоки Sidebar, Footer с version chip и список групп Settings. Цифра памяти —
у version chip (настройка «Memory in the version popover», `app-shell.md:355`, `storage-and-diagnostics.md:346`). У
системного уведомления — источники Pull request, Ticket и отложенный запрос Autopilot. План требует перестроить
Scene.

## Что делаем

1. **Простой уровень.** Summary: из чего состоит окно (sidebar, toolbar, основная область, footer), где Settings и
   Health check. Шаги: раскладка и View buttons; Settings и «Open worfy on»; уведомления и утренняя сводка; data
   folder; Diagnostics.
2. **Under the hood.** Новые файлы data folder; логи Diagnostics и их пределы; сообщения функций в Health check.
3. **Scene** — перестроить по `window-SC`, в духе Living Canvas (spec Epic-а `worfy-guide`, «Стиль: Living Canvas»).
   Flow — обновить подписи, если меняется поток.
4. **`topic.json`.** Источники `app-shell.md`, `notifications.md`, `storage-and-diagnostics.md` — sha базы PR-а.
5. Ссылки на будущие Topic-и `updates`, `pull-requests`, `evidence-and-acceptance` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med` и `scene` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/05: the result of the ticket, claims and their sources · - - · 94c8c618e186488280d7b73c9d199f9e4047b0c9
- [ ] `topic.json` называет три страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `the-window-and-your-data`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line for the-window-and-your-data · mac - · 94c8c618e186488280d7b73c9d199f9e4047b0c9
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 94c8c618e186488280d7b73c9d199f9e4047b0c9
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а The window and your data: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ The window and your data.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/the-window-and-your-data/`

## Итог

Topic `the-window-and-your-data` переписан: `en.json`, `ru.json`, `Scene.tsx` (простой уровень, `viewBox` 976×656, 16
блоков, 12 связей, 5 шагов), `Flow.tsx` (Under the hood, 976×476, 12 блоков, 12 связей), `topic.json`. Три страницы
сверены на базе PR-а `0ca05c7a`; `node scripts/guide-lag.mjs` — exit 0, строки `the-window-and-your-data` в нём нет.
`registry.ts` не тронут: ключи поиска (`data folder`, `notifications`, `diagnostics`, `theme`) по-прежнему верны.

**Схема.** Окно нарисовано так, как оно устроено: слева колонка sidebar с кнопкой Health check под ним, сверху toolbar,
под ним Settings и toast, основная область — рамка Canvas с Ticket-ом и Session, внизу footer. View buttons названы в
заметках трёх мест, где они стоят (sidebar, toolbar, footer), а не стрелками: стрелка «кнопка → Canvas» говорила бы,
что каждая кнопка открывает Canvas. Group colours — только существующие: части окна и вне окна — `machine`, Ticket и
файлы workflow — `workflow`, Session — `agents`, Canvas и Pull requests на GitHub — `project` (как GitHub в Topic-е
`gate-and-github`). Блок Command palette и блок Menu убраны: palette — поле toolbar-а (подпись «⌘K: Settings…»), меню
осталось в тексте (⌘,). Во Flow добавлены workflow hub и PR inbox — ещё два источника Notifier-а; они стоят между main
process и системой, выше и ниже линии Notifier → уведомление ОС, чтобы не пересекать её.

**Находки map.md.**

| Находка | Где закрыта |
|---|---|
| `window-S1` раскладка окна | summary, шаг 1, схема (sidebar, toolbar, рамка основной области, footer) |
| `window-S5` новые источники уведомлений | шаг 3, связи Session/Ticket/Pull requests → System notification, Flow (hub, PR inbox, «parked»), Under the hood: клик Ticket-а и PR очереди gate |
| `window-H1` Settings — модальное окно, группы; Health check | шаг 2, заметка Settings, блок Health check |
| `window-H2` sidebar, 7 View buttons в 3 зонах, footer и version chip | шаг 1, блоки Sidebar, Toolbar, Footer |
| `window-H3` «Open worfy on» | шаг 2 |
| `window-M1` утренняя сводка и её переключатель | шаг 3, заметка Toast, файл `src/main/github/inbox-digest.ts` |
| `window-M2` Settings → Diagnostics, логи, CPU-профили | шаг 5, Under the hood, limit о ротации |
| `window-M3` новые папки и файлы data folder | Under the hood, третий абзац о папке |
| `window-M4` сообщения функций в Health check | Under the hood, последний абзац |
| `window-SC` схема | перестроена, см. выше |

Отложенный запрос Autopilot показан не отдельным блоком, а подписью связи Session → System notification
(«finished, asks, parked») и в шаге 3: по `notifications.md:17` это уведомление Session, его клик открывает Session.
Блок Autopilot внутри рамки Canvas сказал бы, что Run — Node на Canvas. Низкие `window-L1`–`window-L4` не взяты.

**Утверждения и их источники.** `as` = `docs/features/app-shell.md`, `n` = `docs/features/notifications.md`, `sd` =
`docs/features/storage-and-diagnostics.md`, все на `0ca05c7a`. «UTH» — Under the hood.

| Что на схеме или в тексте | Источник |
|---|---|
| Окно — sidebar слева, toolbar над основной областью, footer внизу во всю ширину (summary, схема) | `as:7-11` |
| Семь View buttons — Canvas, Session, Pipeline, Runs, Pull requests, Acceptance, Schedules — в toolbar, на rail или в footer (summary, шаг 1) | `as:9-11`, `as:201-213` |
| Правый клик или перетаскивание переносит кнопку (шаг 1) | `as:255-264` |
| Sidebar: rail разделов, Project switcher; ⌘B прячет (заметка, шаг 1) | `as:31-36`, `as:625` |
| Ширина sidebar 220–640 px, тянется за правый край (шаг 1) | `as:46-54`, `src/shared/settings/app-settings.ts:336-338` |
| Toolbar: View buttons и поле «Search or run…» (заметка) | `as:8-9`, `src/renderer/shell/Toolbar.tsx:91` |
| Version chip открывает popover: версия, Harness, память (шаг 1, заметка Footer) | `as:348-355` |
| Rail открывает Settings (связь «Settings (⌘,)») | `as:36`, `src/renderer/shell/Sidebar.tsx:285-286` |
| Health check — кнопка rail, открывает Settings → Health; точка — худшая строка, красная или жёлтая (шаг 2, заметка) | `as:86-96` |
| Settings — одно модальное окно, группы App, Agents, Workflow, Workspace; открывают rail, palette и ⌘, (шаг 2) | `as:682-684`, `as:621`, `as:415` |
| «Open worfy on» в General: Orchestrator или Canvas, вид, с которого стартует окно (шаг 2) | `as:13-14`, `as:693` |
| Уведомления: Session закончила ход, ждёт разрешения, вопрос, отложенный Autopilot-ом запрос; Ticket ждёт; запрос review, новый ответ (шаг 3, связи) | `n:15-23` |
| Пока окно worfy в фокусе — не показывается; не чаще одного на Session в 10 s (шаг 3, limit) | `n:31-34` |
| Клик открывает Session, Ticket или pull request (шаг 3); Ticket — в Acceptance, если он в её очереди, иначе Pipeline board (UTH) | `n:15-23` |
| PR очереди gate, ждущий больше часа: один раз на последний commit, клик только поднимает окно (UTH) | `n:21`, `n:37-38` |
| Первый фокус дня — один toast со сводкой pull request-ов; выключает Settings → Pull requests (шаг 3) | `n:88-91`, `n:106-107`, `as:705` |
| Toast-ы: не больше 3; info и success — 4 s; «Archived N · Undo» (limit, связь) | `n:67`, `n:74`, `n:77` |
| Папка данных: список Project-ов, Settings, Layout, Card-ы, корзина; в репозиторий не попадает; Ticket-ы, HANDOFF, ADR и транскрипты читаются на месте (шаг 4) | `sd:13-15` |
| worfy / worfy-dev, `WORFY_DATA_DIR`, второй запуск завершается (UTH) | `sd:17-27` |
| `<name>.unreadable-<time>` (UTH) | `sd:44-46` |
| Корзина: записи старше 3 дней при запуске (limit) | `sd:40-42` |
| `usage-index/`, `guard-log/`, `session-states/`, `diagnostics/`; `pr-inbox.json`, `live-sessions.json`, `pause.json` (UTH) | `sd:183-185`, `sd:191`, `sd:201`, `sd:205-206` |
| Сбой запуска — окно и stderr называют шаг; завершённый процесс — строка в logs/ (шаг 5) | `sd:238-239`, `sd:253-263`, `sd:281-282` |
| Main process дольше 200 ms и кадр от 100 ms — строка в diagnostics/; Settings → Diagnostics считает по дням, 14 дней, новые строки, CPU-профили main и окна (шаг 5, UTH) | `sd:243-245`, `sd:351-352`, `sd:372`, `sd:383-392` |
| Ничего никуда не отправляется; ротация на 1 MiB, не больше 4 MiB (UTH, limit) | `sd:362-364`, `sd:372-373` |
| Сбои, которые сразу меняют строку Health check: Codex без GH_TOKEN, Browser на странице входа, Linked machine с другим сертификатом (UTH) | `sd:60-67` |
| Окно светлое или тёмное, как система (summary) | `as:896-897` |
| Flow: workflow hub следит за файлами Ticket-ов; PR inbox; Notifier решает, NoteDisplay показывает | `n:140-145`, `n:163` |
| Flow: счётчик памяти раз в 5 s, пока popover открыт; в popover-е версии | `sd:342-347` |

**Раунд 2** (ревью раунда 1 — REJECTED, одна находка med и три low).

- med: на Flow подписи связей SessionRegistry → Notifier и Workflow hub → Notifier лежали друг на друге (обе на y ≈ 247,5).
  Связь hub теперь выходит снизу hub-а и входит в правый бок Notifier-а, над его парой с уведомлением ОС
  (`fromSide: 'bottom'`, `toSide: 'right'`, `toShift: -22`). Её подпись — на y ≈ 274, между подписью SessionRegistry
  (y ≈ 247,5) и «show» (y = 299). Проверено расчётом по `edgeShape` и 6,2 px на символ (`LivingScene.tsx:55`) для
  всех 12 подписей Flow, EN и RU: ни одна пара рамок подписей не пересекается. Скрипт лежит в
  `test-results/gr05/labels.mts`, вне репозитория.
- low: заметка Health check и шаг 2 называют серое кольцо, пока отчёта ещё нет (`as:91-96`).
- low: шаг 1 называет точку version chip — красная, когда Harness ждёт вас, янтарная, когда ждёт обновление (`as:334-341`).
- low: «Newer parts of the folder» → «Other parts of the folder» (RU «Другие части папки»).
- Исправлено попутно: во Flow 12 связей, а не 13.

Tokens автора: не известны агенту.

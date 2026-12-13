# 05 — Topic The window and your data: sidebar, footer, Settings, Diagnostics, утренняя сводка

Type: task
Status: claimed 2026-12-13T13:53Z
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
- [ ] `topic.json` называет три страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `the-window-and-your-data`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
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

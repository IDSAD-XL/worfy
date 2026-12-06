# 12: Feature page EN и RU, статья Guide

Type: task
Status: done 2026-12-05T21:53Z
PR: #2699
Branch: worfy-project-panel/12
Blocked by: 06, 09, 10, 11
Source: [spec.md](../spec.md), «Ticket-ы», 12; «Решение»; «Решено советником»; «Риски» («Число в sidebar меняет смысл»:
feature page говорит об этом прямо); «Волны», Wave 6

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Английские страницы Feature правят Ticket-ы своего поведения (ADR-0088); перевод в `docs/features/ru/` в PR с
  поведением не считается и отстаёт.
- Страницы о панели Project-а нет. Старт окна описан как старт на Canvas (`docs/features/app-shell.md`,
  `docs/features/canvas.md`).
- Guide — Topic-и в `src/renderer/guide/topics/<id>/` (`topic.json`, `en.json`, `ru.json`, `Scene.tsx`), реестр —
  `src/shared/guide/registry.ts`.

## Что строить

1. Feature page `docs/features/project-panel.md` (имя — предложение) и перевод в `docs/features/ru/`: старт на разговоре
   Orchestrator-а и «Open worfy on»; панель и её вкладки; Needs you — все виды просьб, порядок, «Sent» и «Not recorded
   yet», ответ на Ticket во время Run-а; In work; Context; место и узкое окно; Linked machine и Read only.
2. Прямо сказать, что «N need you» в sidebar заменил «N PR need you» и «N waits» и считает другое: ожидание команды в
   него не входит, точка Pipeline осталась.
3. Поправить страницы, которые описывают старт на Canvas, rail Session view, карточку Project-а и badge-и, и их
   переводы. Оглавление — `docs/features/README.md`.
4. Статья Guide о панели Project-а: новый Topic или раздел Topic-а `sessions` или `projects` — выбор в «Итог».

## Где в коде

- `docs/features/project-panel.md`, `docs/features/ru/project-panel.md` (новые)
- `docs/features/README.md`, `docs/features/app-shell.md`, `docs/features/canvas.md`, `docs/features/sessions.md`,
  `docs/features/projects.md`, `docs/features/acceptance.md`, `docs/features/autopilot.md` и их пары в
  `docs/features/ru/`
- `src/shared/guide/registry.ts`, `src/renderer/guide/topics/` (`sessions`, `projects` или новый Topic)

## Готово, когда

- [ ] Страницы en и ru говорят одно и то же и называют все виды просьб таблицы spec-а; `node scripts/check-feature-docs.mjs`
      — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · c64d195c739149b65bda42cd16795c6fb071ccde
  - evidence: review pass · PR #2699 · - - · e4b7ae918c8e8675338b744dcf294c967010cd4a
- [ ] Страницы о старте окна, rail-е, карточке Project-а и badge-ах описывают новое поведение; смена смысла «N need
      you» названа прямо.
  - evidence: commit pass · worfy-project-panel/12: the Project panel feature page, English and Russian, and its Guide section · - - · c64d195c739149b65bda42cd16795c6fb071ccde
  - evidence: review pass · PR #2699 · - - · e4b7ae918c8e8675338b744dcf294c967010cd4a
- [ ] Статья Guide есть в en и ru; test текстов Guide зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · c64d195c739149b65bda42cd16795c6fb071ccde
  - evidence: review pass · PR #2699 · - - · e4b7ae918c8e8675338b744dcf294c967010cd4a
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47565379116/job/145821290426 · ci - · e4b7ae918c8e8675338b744dcf294c967010cd4a

## Итог

Ticket-ы 03–11 уже описали своё поведение на английских страницах (по ADR-0088 правится только английская): Project panel —
одним длинным абзацем в `sessions.md`, старт окна и карточку Project-а — в `app-shell.md`. Этот Ticket собрал Feature на
своей странице, связал с ней остальные и перевёл то, что поменял Epic:

- **`docs/features/project-panel.md`** (новая) и **`docs/features/ru/project-panel.md`** (шапка `same-pr`). Два Feature.
  «The start of a window»: «Open worfy on», вид остаётся при смене Project-а, Canvas раскладывается один раз невидимо,
  «The Orchestrator did not start:» и Retry, строка Linked machine над Session view, «← Orchestrator», щелчок по «N need
  you», Esc назад из Code story и Runs; `WORFY_OPEN_ON=canvas` у e2e. «Project panel»: место (320–640 px, разговору 360,
  полоса 40), вкладки, таблица всех 13 видов Ask-ов в порядке `ASK_KINDS` (глагол, что ждёт, что показывает, куда идёт
  ответ), один раскрытый Ask, Ask самого Orchestrator-а, ответ на Ticket во время Run-а (`human-input`, строка под
  полем), «Sent» и «Not recorded yet» с Send again, какие остановки Run-а дают Resume (только исход `failed` из
  `STOP_OUTCOMES`), Product Session, которая ждёт, toast, In work, Context, Session, Linked machine и Read only. Раздел
  «"N need you" in the sidebar» прямо говорит, что число заменило «N PR need you» и «N waits» и считает другое: PR —
  один Ask, Ticket — только blocked с `Waits: owner`, Ticket, который ждёт team или другую Machine, ушёл из числа, а
  точка Pipeline его показывает. How it works — hub без опроса, не чаще раза в секунду, revision, `asks.json`, одно
  правило «кого ждёт Ticket», каналы ответов, граница с Assistant-ом, бюджет ADR-0116. Тексты и числа сверены с
  `src/shared/asks/asks.ts`, `src/main/asks/hub.ts`, `src/renderer/project-panel/` и `src/renderer/session/navigation.ts`.
- **Остальные страницы**: строка в оглавлении `README.md` (и в `ru/README.md`); ссылка из `sessions.md`, `app-shell.md`;
  `canvas.md` — Canvas один из видов, окно открывается на нём только по «Open worfy on»; `projects.md` — переключение
  Project-а оставляет вид, окно, загруженное заново, открывается на «Open worfy on»; `acceptance.md` — Ready to check как
  один Ask Needs you и ответ на Ticket из Waits for you в Project panel; `autopilot.md` — Ask-и Resume в Project panel и та же
  пара Resume/Discard у строки `cut off by restart`.
- **Переводы `docs/features/ru/`** `app-shell`, `sessions`, `canvas`, `projects`, `acceptance`, `autopilot`, `README`:
  переведены части, которые поменял этот Epic (старт окна, карточка «N busy · N need you», badge-и, строка Settings →
  General, абзац Project panel и «← Orchestrator», ответ на Ticket во время run-а).
- **Тема Guide Sessions, EN и RU**: абзац summary о Project panel и старте окна, абзац Under the hood о hub-е Ask-ов и строка
  limits (ширина Project panel, пять строк In work, 24 часа до «Not recorded yet»).

Test-ы: нового test-а нет — Ticket меняет документы и тексты Guide. Красным первым был `test/unit/guide-content.test.tsx`
с английскими строками без русских (3 пропуска «missing in ru»), после перевода — зелёный. Прогнаны 14 файлов test-ов
Guide и feature pages (262 test-а), `node scripts/check-feature-docs.mjs`, `node scripts/feature-docs-lag.mjs`, `pnpm
lint`, `pnpm typecheck` — exit 0. Пять mutant-ов, каждый красный: нет русской строки limits (`guide-content.test.tsx`,
«missing in ru»); нет английского абзаца Under the hood (тот же test, «missing in en»); путь `whoWaits.ts` вместо
`who-waits.ts` и ссылка на несуществующий ADR в `project-panel.md` (`check-feature-docs.mjs` exit 1); commit `deadbeef`
в шапке `ru/project-panel.md` (`feature-docs-lag.mjs` exit 1).

Выбор, где Ticket молчит:

- **Имя страницы** — `project-panel.md`, как предлагает Ticket.
- **Статья Guide — раздел Topic-а `sessions`, а не новый Topic.** Project panel стоит в Session view Orchestrator-а, а новый
  Topic требовал бы своей сцены (`Scene.tsx`) и строки в реестре; `src/shared/guide/registry.ts` не менялся.
- **`topic.json` темы Sessions не менялся.** Источник `docs/features/project-panel.md` в нём требует SHA commit-а, а у
  страницы его нет до merge (squash). Пока источник не добавлен, Assistant не назовёт тему Sessions для этой страницы.
- **Абзац Project panel в `sessions.md` оставлен целиком**, к нему добавлена только ссылка на новую страницу: внутри него
  предложения Results, которые параллельно правят Ticket-ы 06 (PR #2696) и 09 `worfy-results`. Перенос или сокращение
  абзаца дали бы конфликт. Текст о Project panel теперь стоит в двух местах.
- **Шапки переводов.** Переводы `app-shell`, `sessions`, `canvas`, `projects`, `autopilot`, `README` отставали и в частях,
  не связанных с Project panel (у `sessions` — 35 commit-ов, у `projects` — 14). Догонять их целиком — вне Ticket-а, поэтому шапки
  несут SHA, с которого они переведены: у `app-shell` `same-pr` заменён на `d9067e4b`, у `autopilot` — на `6244e105`,
  остальные SHA не тронуты. Иначе по правилу `README.md` шапка `same-pr` спрятала бы отставание. `ru/acceptance.md` не
  отставал, его шапка `same-pr` верна.
- **Поправка на `app-shell.md`**: «a Ticket that waits for the team or for a command» → «for the team or for another
  Machine». Точка Pipeline берёт всех, кроме агента (`waitsForPerson`, `src/shared/ipc/project-pulse.ts`), а Ask —
  только владельца (`blockedOnOwner`, `src/shared/acceptance/queue.ts`); «команды» в коде нет.

Не проверено: `pnpm test` целиком и `ci-ok` (пункт 4) — полный набор гонит CI; gate fast не запускался (Mac занят
eval-ом). Как тексты Guide и страницы выглядят в приложении, не смотрелось: приложение не запускалось. Совпадение
русских страниц с английскими test не проверяет, только чтение.

Review round 1 (REJECTED, один med): русские тексты называли термины глоссария Ask и Project panel русскими
словами. ADR-0088 (пункт 2) и `CONTEXT.md` (строка _Avoid_ у Ask) требуют английских: во всех русских текстах PR
(`ru/project-panel.md`, вставки в `ru/app-shell.md`, `ru/acceptance.md`, `ru/autopilot.md`, `ru/sessions.md`,
`ru/projects.md`, `ru/README.md`, `ru.json` темы Sessions), в Code story и в «Итог» теперь Ask / Ask-и и Project panel.
Два необязательных пункта ревью сделаны: в `ru/app-shell.md` badge-и Ask-ов названы все три (с Schedules), а на
`project-panel.md` и в переводе к остановкам run-а без Ask-а добавлен последний Epic очереди, который ждёт вас
(`waits-owner`).

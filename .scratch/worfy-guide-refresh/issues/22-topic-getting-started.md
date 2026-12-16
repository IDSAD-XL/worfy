# 22 — Новый Topic Getting started: First run, Welcome, панель шести шагов, Demo project

Type: task
Status: done 2026-12-15T22:03Z
PR: #3126
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `window` («uncovered: onboarding.md»); находка `page-onboarding` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`onboarding.md` (476 строк) — путь от свежей установки до одного слитого Ticket-а, три части: First run (проверки
Machine и действия, которые чинят найденное), Getting started (шесть шагов в панели справа вверху окна), Demo project
(маленький Project для этих шагов) (`onboarding.md:3-5`). В Epic-е `worfy-guide` страница своего Topic-а не получила;
теперь owner просит добавить всё. Topic `skeleton` ссылается на Getting started и First run, но сам путь не описан
нигде.

Что на странице (строки на базовом commit-е):

- First run: когда открывается сам (`onboarding.md:14`), другие входы (`:31`), страница «Welcome to worfy» для нового
  пользователя (`:19`, `:38`), страница «Meet Assistant» (`:43`), проверки и их порядок (`:50`, `:57`), Fix (`:62`),
  действия (`:91`); проверки только читают, действия всегда спрашивают (`:150`).
- Getting started: слой панели (`onboarding.md:199`), свёрнутая — пилюля «Getting started · n/6» (`:204-205`), новый и
  старый пользователь (`:209`), шаги (`:226`), кольцо на следующей кнопке (`:247`), подсказки (`:259`), «Done» (`:276`),
  ссылка «worfy Guide» (`:279`), Skip и возврат (`:282`).
- Demo project: маленький todo CLI в локальном git, без GitHub, один Epic `todo` и один Ticket `01`; агенты в нём
  работают по-настоящему и тратят usage пользователя (`onboarding.md:346-349`); создание (`:352`), чем отличается от
  другого Project-а (`:379`), стоимость (`:387`), удаление (`:392`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/getting-started/` по образцу `topics/terminal/`: `topic.json`,
   `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'getting-started', title: 'Getting started', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`). Есть команда палитры «First-run checks»: ключ не равен слову команды и не
   отнимает у неё первое место.
3. **Простой уровень.** First run → Welcome → Getting started (шесть шагов) → Demo project → первый слитый Ticket.
   Шаги: проверки и Fix; панель и пилюля n/6; Demo project и его стоимость; Skip и возврат.
4. **Under the hood.** Проверки только читают, действия спрашивают; окружение проверок — то же, что у агентов; шаги
   отмечаются по фактам, а не по кликам; Demo project в Full mode без GitHub; удаление Demo project.
5. **Scene** — First run, панель Getting started, Demo project, Ticket `01`. **Flow** — факты → шаги панели. Цвета —
   существующие группы.
6. **`topic.json`.** Источник `onboarding.md` — sha базы PR-а; `files` — из разделов «Implementation».
7. Блок Map от Ticket-а 25 уже называет `getting-started`. Ссылки — только на Topic-и с origin/main (`projects`,
   `harness`, `workflow`).

## Итог

Новый Topic `getting-started` в `src/renderer/guide/topics/getting-started/` (topic.json, en.json, ru.json, Scene.tsx,
Flow.tsx, spec.ts) и строка `GUIDE_TOPICS` прямо перед `skeleton`, ключи `onboarding`, `welcome`, `demo project`. Ни один
не равен слову команды палитры: у «First-run checks» ключи `first run`, `setup`, `checks`, у «Getting started» —
`getting started`, `demo`, `tour` (`src/renderer/palette/commands.ts:443`, `:469`); точный ключ (`src/renderer/find/search-index.ts:65`)
есть только у команды, поэтому «getting started» и «demo» по-прежнему первыми находят команду. Сверено с
`docs/features/onboarding.md` на `196d903b` — последнем commit-е страницы; на origin/main (`80b3f567`) страница та же.
Ветка начата от `origin/worfy-guide-refresh/25` (PR #3103); после merge #3103 пересажена на origin/main, в её истории
`196d903b` есть. `node scripts/guide-lag.mjs` — exit 0, `getting-started` в выводе нет.

Схема (Scene, 776×416): под заголовком ABOVE THE CANVAS столбец Welcome to worfy → First run → Getting started; справа
Canvas Demo project (вкладка рамки), на нём рамка Epic todo с Ticket 01, Orchestrator демо и Reviewer. Семь шагов: First run
и его входы; проверки и Fix; панель, пилюля и новый/старый пользователь; шаги по фактам, кольцо и подсказки; Demo project и
его стоимость; работа над Ticket-ом; Done, Skip и возврат. Поток (Flow, 1014×504): Orchestrator в своей колонке CLAUDE CODE,
файл отметок под HARNESS HOME, файл Ticket-а под DEMO FOLDER; в MAIN PROCESS прошедший отчёт проверок
сразу в файл состояния (шаг 1), список Project-ов, конец хода и Stages со Status → Progress (шаги 2–6) → файл состояния;
панель под WINDOW. Группы цветов существующие: части окна и код main — `machine`, Orchestrator и
файл отметок — `harness`, Reviewer — `agents`, Epic, Ticket и Stages — `workflow`, Demo project и файл Ticket-а — `project`.
Блоки Demo project, Epic, Ticket и Orchestrator ведут в Topic-и `projects`, `workflow` и `harness` (все есть на origin/main).

Подписи стрелок проверены разовым скриптом вне репозитория (`test-results/`, в git не попадает): для каждого из семи шагов и
для наведения на каждый блок обеих схем, на EN и RU, рамка каждой горящей подписи по `edgeShape` и ширине 6.2 × символов + 14
(`LivingScene.tsx:55`) не касается (допуск 0 px, углы считаются) другой горящей подписи, ни одного блока, ни заголовка
области, ни линии рамки, ни подписи вкладки и не выходит за viewBox; ни одна кривая не проходит через чужой блок или
заголовок области; ни в одном объекте labels нет ключа дважды, ключи блоков, областей, шагов и подписей стрелок разные.
Мутации проверки красные: Orchestrator в x 296 — подпись «a ready text» касается левой линии рамки Canvas; RU «показать,
спрятать» на стрелке панель → файл состояния — подпись налезает на оба блока; повтор ключа в `en.json` — скрипт называет
повтор.

| Утверждение Topic-а | Источник |
|---|---|
| От свежей установки до одного влитого Ticket-а; First run, Getting started, Demo project | `onboarding.md:3-5` |
| First run проверяет, что нужно worfy и Harness на этой Machine, и предлагает действие; без подтверждения ничего не меняется | `onboarding.md:11-12` |
| Открывается сам, пока ни разу не закрыт, потом — только при новой упавшей проверке Machine | `onboarding.md:14-27` |
| Новый пользователь начинает с «Welcome to worfy»: Project + Harness, Orchestrator, Canvas; «Next» ведёт к проверкам | `onboarding.md:19`, `:38-41` |
| Между ними «Meet Assistant», пока предложение в силе | `onboarding.md:43-47` |
| Сначала критичные строки не в OK | `onboarding.md:57-58` |
| Fix у строки, которую чинит безопасная кнопка; действие, которое меняет, сначала спрашивает в диалоге | `onboarding.md:62`, `:91-92` |
| Шаг 1 — в отчёте нет упавшей строки, нужной демо; предупреждение не считается; любой отчёт | `onboarding.md:232`, `:239-240`; `progress.ts:27-35` |
| «First-run checks» в палитре и Settings → Health показывают строки | `onboarding.md:31-33` |
| Панель в правом верхнем углу, над Canvas, под любым диалогом, ничего не блокирует; около 320 px, до 70 % окна | `onboarding.md:193-197`, `:199-201` |
| Свёрнутая — пилюля «Getting started · n/6» | `onboarding.md:204-205` |
| Новому — панель сама; существующему — уведомление «New: Getting started — a guided demo of worfy.» с Open и Not now | `onboarding.md:211-214` |
| Шаг отмечается по факту, в любом порядке, и при работе другим путём; кнопка только у текущего | `onboarding.md:226-227` |
| Кольцо — пока панель развёрнута и у шага есть кнопка; нет, пока демо создаётся, и после отправки из поля, пока шаг не отмечен | `onboarding.md:247-253` (кнопок у шагов 5 и 6 нет, `:236-237`) |
| Подсказка — строка под текущим шагом, пока Ticket демо на Stage с подсказкой | `onboarding.md:259` |
| «Create demo project» ничего не спрашивает и не тратит token-ов; todo CLI в локальном git без GitHub, Epic `todo`, Ticket `01`, `done <n>` | `onboarding.md:348-352` |
| Агенты работают по-настоящему и тратят usage; «Demo agents» под шагом 2: Sonnet чуть дешевле или Opus | `onboarding.md:349`, `:387-388` |
| Кнопки шагов 3 и 4 открывают Orchestrator демо и кладут текст; отправляет пользователь | `onboarding.md:243-245`, `:308-309` |
| Orchestrator работает сам и запускает reviewer-а; reviewer читает изменение и гоняет проверки | `onboarding.md:449-450`, `:267` |
| Review скорее всего найдёт проблему; Orchestrator исправляет в той же ветке | `onboarding.md:272`, `:268` |
| Зелёный Gate full, затем merge в main репозитория; ни PR, ни CI | `onboarding.md:379-380` |
| Done: «Connect your own project» и «Remove the demo project» | `onboarding.md:276-277` |
| Skip прячет панель и ничего не удаляет; «Getting started» в палитре показывает снова | `onboarding.md:282-284` |
| «worfy Guide» внизу панели открывает Guide | `onboarding.md:279-280` |
| Проверки только читают, действия всегда спрашивают; git, gh, node, jq не ставит, даёт команду | `onboarding.md:150-151` |
| Окружение проверок — то же, что у агентов: login shell на Mac | `onboarding.md:153-155` |
| Закрытие пишет `first-run.json` с упавшими проверками | `onboarding.md:162-163` |
| Шаги из фактов, а не нажатий; main не пишет статус Ticket-а; состояние — `getting-started.json` | `onboarding.md:302-306` |
| Окно шагов не отмечает: просит показать или спрятать, создать или удалить демо | `onboarding.md:324-326` |
| Прошедший отчёт проверок сам отмечает шаг 1 в файле состояния, не через GettingStartedProgress | `onboarding.md:177`; `src/main/ipc/first-run.ts:371`, `src/main/getting-started/progress.ts:38-40` |
| GettingStartedProgress: список Project-ов, конец хода Orchestrator-а, Stages и Status Ticket-а | `onboarding.md:302-303`, `:315-317`; `progress.ts:5-10` |
| Отметки пишет Orchestrator через `bin/ticket mark` в файл `runs/worfy-demo/marks` в Harness home; Full mode без origin | `onboarding.md:443-447`; `harness/skills/ship-ticket/step-7-review.md:99-115` |
| Profile готов в шаблоне, token-ы не тратятся до первого сообщения | `onboarding.md:425-426` |
| Ничто не удаляет демо само; удаление сначала проверяет папку и Profile `worfy-demo`, потом спрашивает | `onboarding.md:393-398` |
| Закрывает Session-ы и Terminal-ы в папке, удаляет Profile, Project, папку, снимает шаги 2–6; transcript-ы остаются | `onboarding.md:401-409` |
| 15 с на ответ инструмента, 60 с на вход Claude Code | `onboarding.md:88`, `:67` |
| Папка `worfy-demo`, `-2` … `-100` | `onboarding.md:354` |
| На Windows шаг 1 смотрит ещё Windows version, Architecture, PowerShell, Git Bash | `onboarding.md:293` |
| Для Linked machine Demo project нет, вызовы отклоняются | `onboarding.md:419-420` |

Пункты «Что происходит»: все есть в Topic-е — в шагах схемы, в Under the hood или в ограничениях. Подробности, которые
Topic не берёт: таблица строк проверок и их уровни, порядок групп, «Check again», отчёт между проверками, «Start Getting
started», уведомление Assistant-а существующему пользователю, таблица подсказок, «Show an example», «Use Codex too», шесть
этапов создания и причины отказа, пять Stages и линзы review демо, Windows и Linked machine для First run — Topic сжимает
страницу, они на Full page. Ссылок на будущие Topic-и (`assistant`, `vendors`) нет: их ставит Ticket 23. Новых test-ов нет
(решение 6 spec-а): у схемы нет своего поведения. Снимки (вручную) не сняты: по решению 2 spec-а их снимает владелец после
волны 3. Число потраченных token-ов агенту не известно.

### Раунд 2

Ревью раунда 1 (REJECTED, глубина medium) — что исправлено, EN и RU вместе:

- med: отчёт проверок не идёт в GettingStartedProgress. `src/main/ipc/first-run.ts:371` вызывает `noteFirstRunReport`,
  а та сама отмечает шаг 1 в состоянии (`progress.ts:38-40`). На потоке стрелка «passes: step 1» идёт теперь от First run
  checks прямо к файлу состояния. Progress стоит между фактами в колонке main и отмечает шаги 2–6. Описание потока и
  комментарий `Flow.tsx` говорят то же.
- med: reviewer отметок не пишет, их пишет Orchestrator (`harness/skills/ship-ticket/step-7-review.md:99-115`).
  Исправлены описание потока и `orchestratorNote` («writes the marks»); стрелка `bin/ticket mark` идёт от Orchestrator-а.
- low: в шаге 4 названы исключения для кольца: его нет, пока демо создаётся, и после отправки из поля, пока шаг не
  отмечен (`onboarding.md:249-253`). Из RU summary убрано «каждый раз». Описание потока сокращено до двух предложений.
- low: ссылка на точный ключ теперь с полным путём, `src/renderer/find/search-index.ts:65`. Номер строки оставлен 65:
  `return TIER_KEY` стоит на строке 65 и на этой ветке, и на origin/main (`80b3f567`), а не на 67.

Подписи проверены заново: каждый шаг и наведение на каждый блок обеих схем, EN и RU, против подписей, блоков, заголовков
областей, линий рамок и подписи вкладки, допуск 0 px — пересечений нет.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `onboarding.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/22: Topic Getting started — First run, the six steps, the Demo project · - - · df6bccee9ab34641e48421e4e694166bb1c7d693
- [ ] `topic.json` называет `onboarding.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `getting-started`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0 · mac - · df6bccee9ab34641e48421e4e694166bb1c7d693
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0 · mac - · 0f24e6c02
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0 · mac - · 55efd9d86838d4e4a90118565d00dbed46dd4233
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · df6bccee9ab34641e48421e4e694166bb1c7d693
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 0f24e6c02
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 55efd9d86838d4e4a90118565d00dbed46dd4233
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx` exit 0 · mac - · df6bccee9ab34641e48421e4e694166bb1c7d693
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx` exit 0 · mac - · 0f24e6c02
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx` exit 0 · mac - · 55efd9d86838d4e4a90118565d00dbed46dd4233
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Getting started: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Getting started.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/getting-started/`
- `src/shared/guide/registry.ts`

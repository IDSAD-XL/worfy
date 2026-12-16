# 19 — Новый Topic Evidence and Acceptance: доказательства пунктов и очередь проверок владельца

Type: task
Status: done 2026-12-15T22:03Z
PR: #3126
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `workflow` («uncovered: evidence», «uncovered: acceptance»); находки `page-evidence`, `page-acceptance` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Две страницы без Topic-а, один путь пользователя: пункт Ticket-а доказан — или ждёт владельца.

`evidence.md` (383 строки) — Evidence: строка под пунктом done-раздела Ticket-а, которая говорит, что доказало пункт и
где проверено; worfy показывает состояние каждого пункта на карточке и в Focus mode. Ещё privacy check для Tickets
root публичного репозитория и снимки и клипы как Evidence (`evidence.md:3-9`).

`acceptance.md` (296 строк) — Acceptance: список проверок, которые ждут владельца во всех Project-ах Machine: ручные
пункты Ticket-ов, которые никто не доказал, и Ticket-ы, ждущие его решения. Вид Acceptance, Pass или Fail; решение
уходит Orchestrator-у текстом «Record owner check», skill `owner-check` пишет строку Evidence. Acceptance — не Stage
Human review (`acceptance.md:3-13`).

Что на страницах (строки на базовом commit-е):

- Строка Evidence (`evidence.md:15`), состояние пункта (`:49`), `ticket evidence` — единственный писатель (`:60`), кто
  пишет какую строку (`:80`), чип `Evidence n/m` на карточке (`:108`).
- Privacy check: что читает и находит (`evidence.md:173`, `:179`), картинки (`:195`), как исправить (`:219`), чего не
  ловит (`:223`).
- Снимки и клипы: когда пункту нужна картинка (`evidence.md:281`), клип и contact sheet (`:294`), в матрице (`:300`), в
  Results (`:307`).
- Вид Acceptance: где открывается (`acceptance.md:18`), Linked machine (`:101`); очередь: что ждёт владельца (`:165`),
  отметка «Sent» (`:190`); Stable copy — есть ли изменение в копии владельца (`:237`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/evidence-and-acceptance/` по образцу `topics/terminal/`:
   `topic.json`, `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'evidence-and-acceptance', title: 'Evidence and Acceptance', keys: [...] }`. `title` равен `title` в
   `en.json` (`test/unit/guide-content.test.tsx:43`). Есть View button и команда «Acceptance»: ключ не равен слову
   команды.
3. **Простой уровень.** Пункт → строка Evidence → чип на карточке; ручной пункт → Acceptance → Pass или Fail →
   Orchestrator → `owner-check`. Шаги: строка и её состояние; матрица; Acceptance и Stable copy; снимки как Evidence.
4. **Under the hood.** `ticket evidence` — единственный писатель; кто пишет какую строку; privacy check и чего он не
   ловит; worfy сам ничего не пишет в Ticket (ADR-0002).
5. **Scene** — Ticket с пунктами, Evidence, карточка, Acceptance, owner, Orchestrator. **Flow** — чтение done-раздела
   → очередь в main → вид. Цвета — существующие группы.
6. **`topic.json`.** Источники `evidence.md`, `acceptance.md` — sha базы PR-а; `files` — из их разделов «Implementation».
7. Блок Map от Ticket-а 25 уже называет `evidence-and-acceptance`. Ссылки — только на Topic-и с origin/main
   (`workflow`, `gate-and-github`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат `evidence.md` и `acceptance.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `evidence-and-acceptance`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no evidence-and-acceptance line · mac - · e6ab4db6f71bbef905293abb0a6dd3e452970fe0
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · e6ab4db6f71bbef905293abb0a6dd3e452970fe0
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx` exit 0 · mac - · e6ab4db6f71bbef905293abb0a6dd3e452970fe0
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Evidence and Acceptance: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Evidence and Acceptance.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/evidence-and-acceptance/`
- `src/shared/guide/registry.ts`

## Итог

Новый Topic `evidence-and-acceptance` (EN «Evidence and Acceptance», RU «Evidence и Acceptance»): папка с `topic.json`,
`en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts` по образцу `terminal`, и одна строка реестра прямо перед
`skeleton`. Ключи палитры — `privacy check`, `evidence-check`, `stable copy`, `evidence matrix`, `scrub`: ни один не равен
слову команды. У View-команды Acceptance свои ключи (`acceptance`, `owner checks`, `manual checks`, `pass`, `fail`,
`src/renderer/shell/views.tsx:270`), их Topic не берёт; строка Guide в палитре и так уступает команде (`yields: true`).
`topic.json` называет обе страницы с sha базы `80b3f567`; `node scripts/guide-lag.mjs` — exit 0, строки
`evidence-and-acceptance` нет.

**Scene.** Ticket file в середине; справа Implementer (`agents`) и Orchestrator (`harness`) пишут в него строки, снимок
или клип (`project`) — файл, на который ведёт ref строки screenshot или video (`evidence.md:35`), privacy check (`harness`) читает его метаданные. Слева на Canvas карточка
Ticket-а с `Evidence n/m`; под Canvas вид Acceptance, «You» с Pass или Fail и Stable copy. Пять шагов: строка и
состояние; чип и матрица; Acceptance; Stable copy; снимки и клипы. Ссылки: Canvas → `canvas`, карточка → `workflow`,
Implementer и Orchestrator → `sessions` (все три есть на origin/main). Новой группы цветов не понадобилось; «You» и
Stable copy — `machine`: решение несёт платформу и копию, в которой вы проверяли.

**Flow.** RENDERER: чип и матрица, вид Acceptance. MAIN PROCESS: чтение workflow, сервис Acceptance, StableLine,
ActionLauncher. OUTSIDE WORFY: файлы Ticket-ов. CLAUDE CODE (своя область): Orchestrator и `ticket evidence`, который он
запускает.

**Подписи стрелок проверены на перекрытие.** Скрипт по `edgeShape` (`src/renderer/guide/scene/model.ts`) и ширине
`6.2 × символов + 14` (`LivingScene.tsx:55`), высота 19, на каждом шаге и при hover каждого блока, в EN и RU, для Scene и
Flow: ни одна горящая подпись не касается другой горящей подписи, любого блока, подписи области, заметки tab-а и линии
рамки (допуск 0 px). Ещё он проверяет, что ни одна линия не проходит через чужой блок. Итог: 92 подписи, 0 нарушений.

| Утверждение Topic-а | Источник |
|---|---|
| Evidence — строка под пунктом done-раздела: что доказало пункт, где проверено | `evidence.md:3-4`, `:15` |
| Строка называет платформу и копию, привязана к commit-у; платформа, не имя хоста | `evidence.md:28`, `:36-38`, `:124-126` |
| Состояния Verified, Not verified, Failed; Failed — последняя строка `fail` | `evidence.md:49-55` |
| review сам не доказывает; ручной пункт — только owner-check, screenshot или video | `evidence.md:54` |
| `ticket evidence` — единственный писатель; отказ без `scrub:` у файла снимка и у клипа | `evidence.md:60`, `:69-72` |
| Implementer пишет test-run, gate, commit до PR; Orchestrator — review, ci-check при закрытии и owner-check по слову владельца | `evidence.md:83-90` |
| Карточка: `Evidence n/m`, зелёный — всё доказано, красный — пункт упал; матрица в Focus mode, SHA → commit, `PR #N` → pull request | `evidence.md:108-111`; `src/renderer/canvas/badges/Evidence.tsx:30` |
| worfy не сверяет строку с источником; строка — честная запись | `evidence.md:116-117` |
| worfy только читает файл Ticket-а и не пишет строк (ADR-0002) | `evidence.md:121-122`, `:143-144`; `acceptance.md:9-10` |
| Privacy check читает то, что ветка добавляет в Tickets root; правила находок | `evidence.md:162-163`, `:173-189` |
| `ticket evidence`, `land`, `pnpm lint` останавливаются на находке | `evidence.md:166-171` |
| У снимка читает метаданные, не пиксели; новой картинке нужна строка со `scrub:` | `evidence.md:195-199` |
| Исправление — замена `~`, `<home>`, `<host>`, `<uuid>` | `evidence.md:219-221` |
| Не ловит текст на пикселях, кадры между секундами contact sheet, имя в незнакомой форме | `evidence.md:228-233` |
| Снимок в обеих темах — о виде, клип с contact sheet — о движении; из fixture-сборки | `evidence.md:281-292` |
| Клип: .webm/.mp4, ≤ 60 с, ≤ 8 МБ, без звука, `<name>.sheet.png` рядом | `evidence.md:70-72`, `:204-208`, `:294-296` |
| Миниатюра снимка из `<epic>/evidence/`, клип играет в матрице; на Linked machine — нет | `evidence.md:300-302`, `:314-315` |
| Прошедшая строка screenshot/video — Result Project-а | `evidence.md:307-308` |
| Acceptance — проверки, которые ждут владельца во всех Project-ах Machine; Pass или Fail | `acceptance.md:3-7` |
| Решение уходит Orchestrator-у как «Record owner check», skill `owner-check` пишет строку; Pass ставит `[x]`, Fail заводит Ticket доработки | `acceptance.md:7-9`, `:83-85`; `evidence.md:95-97` |
| Acceptance — не Stage Human review | `acceptance.md:10-12` |
| Где открывается: View button, раздел sidebar, Needs you, Command palette, уведомление о Ticket-е из очереди | `acceptance.md:20-34` |
| «Checks that wait for you» | `acceptance.md:22-23`; `src/renderer/shell/views.tsx:258` |
| Checked in: платформа и копия | `acceptance.md:75-82` |
| Sent до строки owner-check, Not recorded yet через 24 часа | `acceptance.md:88-91`, `:190-194` |
| Fail требует комментария; при Autopilot Pass и Fail неактивны | `acceptance.md:72-73`, `:93-94` |
| Linked machine: очередь той Machine; с Read only Pass и Fail неактивны | `acceptance.md:103-105` |
| Что ждёт владельца; группы Ready to check, Update first, Waits for you, Failed, Older (14 дней) | `acceptance.md:165-186` |
| Очередь считается в main по модели workflow; вид только рисует | `acceptance.md:121-122`, `:198` |
| Сервис держит Sent-отметки; StableLine спрашивает gh и git и хранит ответы | `acceptance.md:227-229`, `:268-278` |
| Stable copy только у Project-а репозитория worfy; Update first и Update worfy при Available update | `acceptance.md:241-247`, `:259-260` |
| Stable copy not checked — повтор примерно через 5 минут | `acceptance.md:249-252` |
| `acceptance.changed`, `actions.ownerCheck`, `ActionLauncher.ownerCheck` | `acceptance.md:120`, `:131`, `:149-150` |

Каждый пункт «Что происходит» есть в Topic-е. Находок high и med за этим Ticket-ом в map.md нет, кроме самих страниц
(`page-evidence`, `page-acceptance`). Строки страниц, которые называет Ticket, проверены на базе `80b3f567`: все верны.

Снимки (пункт «вручную») не сделаны: по решению 2 spec-а их снимает владелец. Tokens автора не известны.

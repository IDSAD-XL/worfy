# 14 — Новый Topic Assistant: агент Machine над всеми Project-ами

Type: task
Status: done 2026-12-15T19:41Z
PR: #3116
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `sessions` («uncovered: assistant»); находка `page-assistant` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`assistant.md` (608 строк) — Assistant: собственный агент worfy, один на Machine, над всеми её Project-ами. Он
замечает работу, которая стоит или ждёт пользователя, говорит почему и готовит следующий шаг. Сам он делает только
короткий закрытый список внутренних действий worfy, остальное предлагает. Кода не пишет, Epic не ставит в очередь,
ничего не публикует вне worfy. Каждое пробуждение — новая Claude Code Session вне Project-ов, без Node на Canvas.
Выключен, пока пользователь не включит (`assistant.md:3-9`). Это не Orchestrator и не Terminal AI. Topic-и
`projects`, `browser` и `map-of-worfy` упоминают его мимоходом.

Что на странице (строки на базовом commit-е):

- Включение: переключатель в Settings → Assistant → General (`assistant.md:15`), предложение раз на Machine (`:25`),
  знакомство (`:42`).
- Раздел Assistant — первая секция rail (`assistant.md:83`); карточки Schedules (`:143`).
- Duties и Action modes (`assistant.md:257`, `:277`); что делают действия закрытого списка (`:290`); Settings →
  Assistant → Duties (`:310`); пауза после 5 проигнорированных предложений (`:317`); Memory (`:323`).
- Проверки источников (`assistant.md:350`): рабочие часы (`:380`), время (`:385`), сбои (`:390`).
- Пробуждения, дневной предел и расход (`assistant.md:429`, `:433`, `:446`, `:482`).
- Уведомления (`assistant.md:515`); чего Assistant никогда не делает (`:562`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/assistant/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'assistant', title: 'Assistant', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Что это и чем отличается от Orchestrator-а; включение; раздел в rail; Duties и Action modes;
   уведомления.
4. **Under the hood.** Пробуждение — новая Session без Project-а; закрытый список действий; проверки источников и
   рабочие часы; дневной предел пробуждений и оценка расхода; пауза после игнорирования; что он никогда не делает.
5. **Scene** — Machine, Project-ы, Assistant над ними, предложение → пользователь. **Flow** — событие → attention core в
   main → пробуждение → предложение. Цвета — существующие группы.
6. **`topic.json`.** Источник `assistant.md` — sha базы PR-а; `files` — из разделов «Implementation».
7. Блок Map от Ticket-а 25 уже называет `assistant`. Ссылки — только на Topic-и с origin/main. Ссылку на будущий
   `schedules` ставит Ticket 23.

## Итог

Новый Topic `assistant` в `src/renderer/guide/topics/assistant/` (topic.json, en.json, ru.json, Scene.tsx, Flow.tsx,
spec.ts) и строка `GUIDE_TOPICS` прямо перед `skeleton`, ключи `duties`, `action modes`, `attention items`,
`morning summary`, `speech card` — ни один не равен слову команды палитры. Сверено с `docs/features/assistant.md` на
`1ac5c3c2` — последнем commit-е страницы на origin/main; ветка пересажена на origin/main, чтобы этот commit был в её
истории. `node scripts/guide-lag.mjs` — exit 0, `assistant` в выводе нет.

Схема (Scene, 860×440): под заголовком THIS MACHINE — Slack и Jira, Project-ы и Closed list слева; ядро внимания,
Assistant и Limits в середине; Speech card и раздел Assistant справа; Linked machine внизу справа под своим заголовком OTHER
MACHINE. Шесть шагов. Поток (Flow, 1014×580): события и коннекторы → ядро внимания → решение о пробуждении (его держат
Limits) → Session Assistant-а в своей колонке CLAUDE CODE → worfy-app → закрытый список и вид → раздел. Группы цветов
существующие: Assistant и его Session — `agents`, как на Map of worfy; Project-ы — `project`; Slack и Jira — `tools`; код
main и части окна — `machine`, как в Topic-е The window and your data. Блоки Projects, Limits и Linked machine ведут в
Topic-и `projects`, `sessions` и `link`. Подписи стрелок проверены разовым скриптом вне репозитория: для каждого из шести
шагов и для наведения на каждый блок обеих схем, на EN и RU, рамка каждой горящей подписи по `edgeShape` и ширине
6.2 × символов + 14 не пересекает другую горящую подпись, ни один блок и ни один заголовок области; ни одна кривая не
проходит через чужой блок или заголовок области. Рамок (frames) у схем нет.

| Утверждение Topic-а | Источник |
|---|---|
| Свой агент worfy, один на Machine, над всеми её Project-ами; замечает, объясняет почему, готовит шаг | `assistant.md:3-4` |
| Не Orchestrator и не Terminal AI | `assistant.md:8-9` |
| Сам — только закрытый список (например, продолжить Session после сброса Limits), остальное предлагает | `assistant.md:4-5` |
| Не пишет код, не ставит Epic в очередь, ничего не публикует вне worfy | `assistant.md:6`, `:568-569` |
| Выключен, пока не включат; переключатель «Assistant on this Mac» в Settings → Assistant → General | `assistant.md:7`, `:15` |
| Предложение — один раз на Machine | `assistant.md:25` |
| Знакомство в Chat без модели и token-ов; рабочие часы меняются только по Apply | `assistant.md:42`, `:52-54` |
| Ядро внимания в main работает и при выключенном Assistant-е | `assistant.md:61` |
| Раздел — первый в rail; Waits: Needs you now, Waiting, Proposals, Snoozed | `assistant.md:83`, `:90-95` |
| Пробуждения: срочное (Run остановлен не пользователем), пачка в рабочие часы, утро, ваше сообщение | `assistant.md:437-440` |
| Пачка — через 15 мин после самого старого пункта, не раньше часа после прошлого пробуждения | `assistant.md:438` |
| Limits и дневной предел держат пробуждение не от пользователя; 80 % окна на 5 часов; 20 в сутки, 1–200 | `assistant.md:446-448` |
| Duty решает, что показать и что делать; режимы On its own, Pre-approved, Ask me, Leave to me | `assistant.md:261`, `:277-284` |
| Prepare показывает точный текст; карточка «before → after» меняет настройку только по Apply | `assistant.md:117-119`, `:129-130` |
| Schedule меняет только клик пользователя на карточке | `assistant.md:143-144` |
| Речевая карточка у иконки в rail, нет карточки, пока раздел впереди | `assistant.md:522-524` |
| Карточка берёт пункты из вида, который строит main (на схеме — связь ядро → Speech card) | `assistant.md:550` |
| Session — отдельный процесс Claude Code, единственные tools — `worfy-app` (своя колонка CLAUDE CODE на потоке) | `assistant.md:460-466`, `:582` |
| Linked machine — другая Machine (свой заголовок OTHER MACHINE на схеме) | `assistant.md:192-195` |
| Системное уведомление — пока worfy не впереди, только срочное, только в рабочие часы | `assistant.md:540` |
| Пункты Linked machine — только для чтения, их ведёт её Assistant, не уведомляют | `assistant.md:193-195`, `:546` |
| Session: opus, 40 ходов, 15 минут, папка вне Project-ов, без CLAUDE.md и настроек, без transcript-а | `assistant.md:460-462` |
| Только tools `worfy-app`: чтение, feature pages, предложения, `action_run`, заметки в памяти | `assistant.md:463-467` |
| Только Claude Code, не Codex | `assistant.md:480` |
| Закрытый список — код main без модели, одна дверь и её проверки, только свой текст | `assistant.md:328-333` |
| Settings → Assistant → Duties: переключатель, источники, порог, режимы только из разрешённых | `assistant.md:310-311` |
| Dislike пишет правило в память; Settings → Assistant → Memory с Delete | `assistant.md:123-126`, `:323` |
| Пауза Duty после 5 подряд; 3, 5, 10 или 20; снимает только пользователь | `assistant.md:317-318` |
| Проверка Slack/Jira — разовый вызов Haiku с read tools одного коннектора; своего token-а нет; текст — данные | `assistant.md:404-405`, `:411` |
| Рабочие часы по умолчанию пн–пт 09:00–18:00; проверки спят вне них, срочное доходит | `assistant.md:380-383` |
| После 3 сбоев подряд — вдвое, вчетверо, до суток | `assistant.md:395-396` |
| Доля Limits — оценка; worfy видит только использование окна | `assistant.md:482` |
| Журнал — 14 дней; пункт удаляется через 14 дней после последнего события | `assistant.md:168`, `:226` |
| Никогда не запускает Fix checks, Resolve conflicts, Address comments; на Linked machine действие, предложение, Prepare отклоняются | `assistant.md:573-575` |
| Вид строит main из ядра и Duty; окно только рисует и шлёт клики | `assistant.md:229-230` |
| Решение о пробуждении берёт пункты прямо из ядра, без Duty | `src/main/assistant/wake/app.ts:32` (страница здесь не говорит, через что) |

Пункты «Что происходит»: все есть в Topic-е. Подробности, которые Topic не берёт: тексты переключателя и даты «On since»,
вкладки Summary и Journal по отдельности, Prepare в деталях, кнопки пункта, правила Project-а (`assistantRules`), расписание
проверок (±10 %, первый взгляд на сутки назад), CI main-ветки как источник, оценка доли недели через Limits ledger —
Topic сжимает страницу, они на Full page. Ссылки на будущий Topic `schedules` нет: её ставит Ticket 23. Снимки (вручную)
не сняты: по решению 2 spec-а их снимает владелец после волны 3. Число потраченных token-ов агенту не известно.

### Раунд 2

Ревью раунда 1 (REJECTED, глубина medium) — что исправлено:

- med: на потоке Session Assistant-а стояла без заголовка области и читалась как часть MAIN PROCESS. Теперь у неё своя
  колонка с заголовком CLAUDE CODE (ключ `claude`, EN и RU, как в Topic-е Harness). Блок поднят в ряд решения о
  пробуждении; связь «новая Session» идёт ровно вправо, «вызовы tools» — вниз к worfy-app. Описание потока говорит, что
  Session — отдельный процесс (`assistant.md:460-466`, `:582`).
- low: «when not in front» теперь идёт от ядра внимания к Speech card, а не от раздела: карточка берёт пункты из вида
  (`:550`), раздел только решает, видна ли она (`:524`). Шаг 6 называет свои связи явно.
- low: в RU одна и та же метка `events` была и заголовком блока, и подписью стрелки, и блок получал «события» со строчной
  буквы. Подпись стрелки потока теперь под своим ключом `eventsIn` (EN и RU). Разовый скрипт проверяет, что в объекте
  labels нет одного ключа дважды.
- low: Machine на схеме — заголовок области THIS MACHINE над всей схемой и OTHER MACHINE над блоком Linked machine.
  Связь Linked machine → раздел сдвинута вправо, мимо этого заголовка. Ширина схемы стала 860.
- low: в Under the hood убраны повторы. Последний абзац больше не повторяет summary, там только то, чего в summary нет:
  Fix checks… и отказ на Linked machine. Первое ограничение не повторяет шаг 3 («ваши сообщения не считаются»). Первый
  абзац сокращён.
- low: RU `coreNote` — «в main, даже когда Assistant выключен»; RU шаг 3 больше не читается так, будто пачка тоже
  приходит сразу.

Подписи проверены заново для всех шагов и наведения на каждый блок, EN и RU: друг с другом, с блоками, с заголовками
областей; рамок нет. Мутации проверки: связь Linked machine без сдвига — скрипт называет пересечение с OTHER MACHINE;
повтор ключа `events` в RU — скрипт называет повтор.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `assistant.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/14: the Topic Assistant — worfy's own agent over all Projects of a Machine · - - · ea1c9c26d
- [ ] `topic.json` называет `assistant.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `assistant`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0 · mac - · ea1c9c26d
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0 · mac - · daa01b202
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · ea1c9c26d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · daa01b202
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx` exit 0 · mac - · ea1c9c26d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx` exit 0 · mac - · daa01b202
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Assistant: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Assistant.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/assistant/`
- `src/shared/guide/registry.ts`

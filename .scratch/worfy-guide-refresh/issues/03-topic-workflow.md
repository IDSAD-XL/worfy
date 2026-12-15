# 03 — Topic Workflow: Needs attention, правила Wave, строка агента и действия карточки

Type: task
Status: done 2026-12-15T19:41Z
PR: #3105
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `workflow`; находки `workflow-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `workflow` (`src/renderer/guide/topics/workflow/`) сверен с `workflow.md` на `74d5ad8d` и с `epic-overview.md`
на `10f35c69`. С тех пор у них 46 и 1 commit. Единственный commit `epic-overview.md` — тот, что писал Topic: там
ничего не устарело (`epic-overview.md:8-30`).

**Что Topic говорит неверно.**

- `workflow-S1`. `step1`: «Done Tickets fold into the Done column; the others stand in levels by dependency». Есть ещё
  колонка `Needs attention`: «Blocked by» не список, пуст или отсутствует, blocker вне Epic-а, цикл
  (`workflow.md:83-84`).
- `workflow-S2`. `step2` и подпись `waveNote`: «whose files no other Ticket holds, form the ready Wave». Теперь Ticket
  без «Blocked by» или с пустым не входит в Wave; blocker должен быть done в checkout, не только в ветке; Ticket, чью
  ветку worktree не удалось прочитать, не входит (`workflow.md:116-125`).
- `workflow-S3`. Binding: summary и `step5` — «launch, ticket claim, branch, or your drop». Сигналов семь, от
  сильного: ручной drop, запуск worfy, последний `ticket claim`, `/epic-wave`, ветка или папка worktree,
  `/ship-ticket`, первый путь Ticket-а в задаче Subagent-а (`workflow.md:607-616`). Низкий приоритет.

**Чего в Topic-е нет (high).**

- `workflow-H1`. Строка статуса агента на карточке: что он делает и сколько длится шаг, `Running pnpm test · 12 s`
  (`workflow.md:21-22`, `:32`).
- `workflow-H2`. Действия карточки: Changes открывает изменения Ticket-а на всё окно, всегда активно, на Linked machine
  только чтение (`workflow.md:140`); Resolve conflicts, Fix checks, Address comments — когда PR этого требует
  (`:141`).

**Чего нет (med).**

- `workflow-M1`. Stage-и Release (ждёт tag или опубликованную версию строк `Release:`), Check `<name>`, Deploy
  (`workflow.md:384-387`); чип `Repo:` у Ticket-а над несколькими репозиториями (`:16`).
- `workflow-M2`. Чип Evidence на карточке и матрица «Evidence · n of m» над текстом Ticket-а (`workflow.md:52-53`,
  `:64-65`); вид Acceptance для ручных пунктов (`:113`). Подробно — будущий Topic `evidence-and-acceptance` (Ticket 19).
- `workflow-M3`. Ячейка Approvals на Human review (`workflow.md:404`) и `Waits: team · 1/2 approvals` на доске
  (`gate-and-github.md:705`); бейджи review threads (`gate-and-github.md:610`).

**Схема.** `workflow-SC`: схема верна. На карточке Ticket-а можно добавить подпись строки агента и кнопку Changes;
главного блока не хватает.

## Что делаем

1. **Простой уровень.** Шаги 1, 2, 5 — по `workflow-S1..S3`. Новый шаг: карточка Ticket-а — строка агента, чипы
   (Evidence, Approvals), действия Changes, Resolve conflicts, Fix checks, Address comments.
2. **Under the hood.** Правила ready Wave полностью; `Needs attention`; Stage-и Release, Check, Deploy; Binding —
   семь сигналов списком.
3. **Scene** — по `workflow-SC`. Flow — только если новые части меняют поток данных.
4. **`topic.json`.** Источники `workflow.md`, `epic-overview.md` — sha базы PR-а.
5. `test/unit/guide-content.test.tsx:108` требует ключ `epic overview` у `workflow` — он остаётся. Ссылку на
   `evidence-and-acceptance` и `pull-requests` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med` и `scene` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `workflow`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no workflow line · mac - · 14769d410aed1c27d03b13cfb3affe1e03779c98
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 14769d410aed1c27d03b13cfb3affe1e03779c98
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Workflow: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Workflow.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/workflow/`

## Итог

Topic `workflow` сверен с `docs/features/workflow.md` и `docs/features/epic-overview.md` на `0ca05c7a` (база PR-а);
`topic.json` называет обе страницы с этим sha, `node scripts/guide-lag.mjs` — exit 0, строки `workflow` нет. Тронута
только папка `src/renderer/guide/topics/workflow/`: `en.json`, `ru.json`, `spec.ts`, `topic.json`.

**Что изменилось.** Шаги 1, 2 и 5 исправлены по `workflow-S1..S3`; новый шаг 6 — карточка Ticket-а: строка агента,
чип Evidence, Changes, Resolve conflicts, Fix checks, Address comments. В summary — одна фраза о строке агента. Under
the hood получил пять абзацев: правила ready Wave полностью и `Needs attention`; строка агента и действия карточки;
Evidence и Acceptance кратко; Stage-и Check, Release, Deploy, чип `Repo:`, ожидания Answers и Approvals; семь сигналов
Binding-а по порядку. В лимит stuck добавлен Release (24 часа). В таблицу файлов — `ticket-agent-line.ts`,
`actions/Changes.tsx`, `actions/pr-follow-choices.ts`.

**Схема (`workflow-SC`).** Под карточкой Ticket 02, внутри рамки Epic-а, два чипа: строка агента
`Running pnpm test · 12 s` (группа `agents`: это строка агента) и кнопка `Changes` (группа `workflow`, ведёт на страницу
`changes.md`, Topic-а у неё пока нет). Рамка Epic-а выросла со 148 до 200. Чтобы связи Session с карточкой не шли
сквозь чипы, Session сдвинута влево (x 256), её связи Ship ticket и Binding входят в карточку слева; связь
`its step on the card` идёт от Session к чипу строки. Файлы Ticket-ов переехали вниз колонки NOT NODES, рядом с Session:
иначе ticket claim пересекал бы карточку. GitHub — наверху колонки. Геометрию проверил временный скрипт
(`test-results/gr03/geometry.mts`, не в commit-е): ни одна связь не проходит через чужой блок, связи не пересекаются,
блоки не перекрываются, подписи Ship ticket и Binding стоят в 64 единицах друг от друга. Чип Changes — пунктирный, как
всё «вычисляемое и нигде не хранимое»: вид Changes читает git и ничего не хранит. Flow не тронут: строка агента и
действия карточки не меняют поток данных workflow и Pipeline, который он рисует.

**Решено без владельца.** Подпись чипа `waveNote` («Tickets to take now, computed and stored nowhere») не содержит
устаревшей фразы, которую назвал аудит: эта фраза была в `step2`, она исправлена; `waveNote` оставлен. Чипы review
threads и approvals на карточке (`gate-and-github.md:610-612`) — находка `gate-H1` Ticket-а 04; здесь из `workflow-M3`
взяты ячейки Answers и Approvals доски по `workflow.md:403-404`. Evidence и Acceptance — коротко (`workflow-M2`),
подробно — будущий Topic `evidence-and-acceptance` (Ticket 19); ссылки на него и на `pull-requests` ставит Ticket 23.
Необязательные low-находки `workflow-L1`, `workflow-L2` не взяты.

**Утверждения и их источники.** `w.md` = `docs/features/workflow.md`, `eo.md` = `docs/features/epic-overview.md`, оба на
`0ca05c7a`.

| Что в тексте или на схеме | Источник |
|---|---|
| Пока агент работает, карточка показывает, что он делает и сколько длится шаг, `Running pnpm test · 12 s`; чип строки агента | `w.md:22-23`, `:32-37`, `src/renderer/canvas/ticket-agent-line.ts:1-12` |
| Строка — из Binding-а; у Session, которую запускает worfy, пока идёт ход или ждёт ответа, и у её работающего Subagent-а; Claude Code из терминала строки не даёт | `w.md:34-37`, `:43-44` |
| Два агента — строка того, чей шаг начался позже, и `+1` | `w.md:40-41` |
| Шаг 1: Done — колонка-стопка, остальные по уровням, нечитаемая блокировка — `Needs attention` | `w.md:78-84` |
| Шаг 2 и Under the hood: правила ready Wave (строка Blocked by не пуста и читается, блокер вне Epic-а, цикл из сделанных, done в checkout, удержанные файлы, `/` держит папку, прочитанная ветка, без раздела следа ничего не держит) | `w.md:116-128`, `src/shared/workflow/waves.ts:4-9`, `:16-21` |
| `Needs attention`: Blocked by не список, пуст или нет, блокер вне Epic-а, цикл; карточка называет причину | `w.md:84`, `:24-25` |
| Шаг 5 и Under the hood: семь сигналов Binding-а по силе; с третьего сигнал с чужим Ticket-ом или Epic-ом пропускается | `w.md:607-620`, `src/shared/binding/resolve.ts` |
| Шаг 6: чипы, среди них `Evidence n/m`, и действия | `w.md:26-27` |
| Changes: Ticket с веткой worktree, строкой `Branch:` или в работе; активна всегда, и на Linked machine только для чтения; открывает изменения на всё окно; читает git, ничего не пишет | `w.md:140`, `src/renderer/canvas/actions/Changes.tsx:5-9` |
| Resolve conflicts, Fix checks, Address comments: из PR inbox, первая причина — кнопка, остальные под `▾`; свой PR; Session, привязанная к Ticket-у, если транскрипт писался за 24 часа, иначе новая; отказ при Autopilot и Wave Epic-а у Orchestrator-а | `w.md:141`, `src/renderer/canvas/actions/pr-follow-choices.ts:1-8` |
| `Evidence n/m`: n из m пунктов подтверждены строками Evidence, их пишет `ticket evidence`; зелёный — все, красный — провал | `w.md:49-52` |
| Матрица `Evidence · n of m verified` над текстом в Focus mode | `w.md:63-66` |
| Ручной пункт — один шаг `Do: … → Expect: …` («Сделай: … → Должно быть: …»), владелец принимает или проваливает его в Acceptance | `w.md:107-114` |
| Check `<name>`, Release, Deploy и их условия | `w.md:384-387` |
| Чип `Repo:` (или `no repo`) в Project-е над несколькими репозиториями | `w.md:16-17` |
| `Waits: 2 answers`, `Waits: team · 1/2 approvals` на Human review | `w.md:403-404` |
| Stuck 24 часа: Human review, Release, Awaiting merge, `Waits:` owner или team | `w.md:436` |
| Без изменений, перепроверено: рамка и карточки, стрелки от блокеров, статус пишут агенты, ветка поверх checkout-а, Ship ticket и Run wave, stepper и доска, путь и Returns, пунктирная линия Binding-а, вычисляется и не хранится, лимиты 300 мс, 60 с, 32 минуты, 5 минут, 30 и 360 вызовов | `w.md:11`, `:58-61`, `:86-89`, `:130-147`, `:159`, `:190-191`, `:271`, `:359-364`, `:399`, `:428`, `:491-493`, `:538-541`, `:623`, `:650-652` |
| Epic overview: вход двойным щелчком по рамке и строке sidebar, Undo до десяти правок, 20 Ticket-ов за раз, модель не вызывается, `not in main yet` | `eo.md:16-17`, `:123`, `:134`, `:153`, `:156` |

**Проверки.** Все десять guide unit test-ов, `node scripts/vitest-electron.mjs <файлы>` — exit 0, 196 test-ов.
Мутанты (временные, откачены): без `changesNote` в `ru.json` — красный `workflow: every string has its English and its
Russian version`; без `Changes.tsx` в `topic.json` — красный `workflow: Under the hood describes exactly the files
topic.json names`. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0 (в нём `evidence-check --changed`). Gate по брифу не
запускался. Снимки — пункт `(вручную)`, агент их не снимал: проверить визуально ширину чипа
`Running pnpm test · 12 s` (оценка по ширине глифов — около 150 из 160) и подписи связей в обоих языках.

**Tokens.** Автор: около 170 тыс. токенов контекста (оценка, точного счётчика у агента нет).

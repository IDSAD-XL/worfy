# 16 — Новый Topic Product Session: советник владельца, Mind map, critic

Type: task
Status: done 2026-12-15T22:03Z
PR: #3126
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `sessions` («uncovered: product-session»); находка `page-product-session` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`product-session.md` (570 строк) — Product Session: Session вида `product`, советник Product owner-а. Она
раскладывает продуктовый вопрос, спрашивает по одному вопросу, ищет факты, делает прототип, пишет черновики Epic-ов и
спорит; какие Epic-и есть и в каком порядке, решает owner — Product Session никогда не ставит Epic в очередь
(`product-session.md:13-16`). Topic `projects` упоминает только её прототипы.

Что на странице (строки на базовом commit-е):

- Открытие: кнопка «Product Session» в разделе Sessions sidebar и команда палитры «New Product Session»; только
  Claude Code (`product-session.md:19-21`).
- Модель: всегда `opus`, высший effort, Eco mode её не касается (`product-session.md:26-28`).
- Экран и чат «Conversation with the advisor» (`product-session.md:30`, `:82`); чего она не может (`:136`); её правила
  (`:169`); сохранение (`:175`).
- Mind map: тема — папка (`product-session.md:311`), узлы (`:326`), какая тема показана (`:340`), руками только
  двигать и сворачивать (`:381`), чипы в чате (`:401`), живая перерисовка (`:416`), tools агента (`:429`).
- Critic, идеи и доля принятых советов (`product-session.md:499`, `:503`, `:516`, `:523`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/product-session/` по образцу `topics/terminal/`: `topic.json`,
   `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'product-session', title: 'Product Session', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры (есть команда «New Product Session»).
3. **Простой уровень.** Что это и чем отличается от Orchestrator-а; как открыть; Mind map; critic и доля принятых
   советов; не ставит Epic в очередь.
4. **Under the hood.** Вид Session-а, а не новая Node; пределы вида; запись файлов темы (`docs/product/<topic>/`);
   MCP-сервер `worfy-mind-map`; Mind map рисует React Flow; critic — Subagent `worfy:critic`.
5. **Scene** — owner, Product Session, Mind map, critic, черновик Epic-а → owner. **Flow** — tools Mind map → файлы
   темы → живая перерисовка. Цвета — существующие группы.
6. **`topic.json`.** Источник `product-session.md` — sha базы PR-а; `files` — из разделов «Implementation».
7. Блок Map от Ticket-а 25 уже называет `product-session`. Ссылки — только на Topic-и с origin/main (`sessions`,
   `harness`, `workflow`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `product-session.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `product-session.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `product-session`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, product-session not named · mac - · ff0e684524bc839a656369ec50ff4b36bcf14a69
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · ff0e684524bc839a656369ec50ff4b36bcf14a69
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · ff0e684524bc839a656369ec50ff4b36bcf14a69
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Product Session: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Product Session.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/product-session/`
- `src/shared/guide/registry.ts`

## Итог

Topic `product-session` (`src/renderer/guide/topics/product-session/`): `Scene.tsx` (простой уровень, `viewBox`
1016×490, 9 блоков, 13 связей, 5 шагов проигрывателя), `Flow.tsx` (поток данных Under the hood, 1030×440, 4 области,
9 блоков, 9 связей), обе схемы в `spec.ts`; `en.json`, `ru.json`, `topic.json` и одна строка `registry.ts` перед
`skeleton` (ключи поиска `mind map`, `critic`, `accepted advice`). Ключ совпадает с запросом точно и потому стоит выше
любого совпадения в названии или detail команды (`matchScore`, `src/renderer/find/search-index.ts:65`, `:78`). Поэтому
`advisor` и `product owner` убраны: оба слова есть в detail команды New Product Session
(`src/renderer/palette/commands.ts:218`). Оставшихся трёх слов нет ни в одной команде палитры (проверено `grep` по
`src/renderer`). По «product session» и «product» строка Guide уступает New Product Session: одинаковый уровень
совпадения, а строка Guide `yields`. `topic.json` сверен с `docs/features/product-session.md` на
`33fc639e` — последний commit страницы; на базе PR-а (origin/main `80b3f567`, после merge #3103 Ticket-а 25) страница та же.
Блок Product Session на Map of worfy (Ticket 25) теперь открывает этот Topic. На схеме Critic ведёт в Topic `harness`
(пока его нет — на `skills-agents-and-hooks.md`, страницу, которая называет critic-а), черновик Epic-а — в `workflow`,
Orchestrator — в `sessions`; остальные блоки только подсвечиваются.

Решено без владельца. Цвета — только существующие группы `scene-colours.ts`: Product Session и critic — `agents`
(«Sessions and Subagents»), Orchestrator — `harness`, черновик Epic-а — `workflow`, review, папка темы и Mind map,
которая её показывает, — `project`, код worfy в main — нейтральный `machine`. Для Mind map в `scene-colours.ts` нет
своей строки: она — документы темы в Project-е. У человека-владельца своей группы нет: «You» взят нейтральным `machine`.
Доля принятых советов — chip: она нигде не хранится (`product-session.md:546`), а chip на схемах Guide — «то, что
вычисляется и нигде не хранится» (`model.ts`, `BlockShape`). В Flow каждый блок стоит под подписью области, где он
работает или лежит. SESSIONS — Claude Code этой Product Session и Orchestrator. MAIN PROCESS — guard, сервер, SaveSignal,
MindMapWriter, docs watch. PRODUCT SESSION FOLDER — папка темы. RENDERER — Mind map. Связи «drag, fold →
MindMapWriter» на схеме нет: она пересекала бы связь «папка → watch». Это говорят текст Under the hood и подпись
`product.layout` в нём.

Подписи связей проверены скриптом (вне репозитория, в `test-results/`), в EN и RU, для каждого шага и для наведения на
каждый блок обеих схем. Рамка подписи посчитана из `edgeShape` (`model.ts`): ширина 6,2 × символов + 14
(`LivingScene.tsx:55-56`), высота 19. Касание считается пересечением, углы тоже. Проверено так: две горящие подписи не
пересекаются; ни одна подпись не заходит на блок или подпись области; подпись области не заходит на блок и не выходит
за `viewBox`; ни одна кривая не идёт по чужому блоку; каждая строка заметки помещается в блок. Ещё проверено, что ни
один ключ JSON не служит сразу блоку, подписи связи и области. Первый прогон нашёл подпись «writes» связи Product
Session → Epic draft на блоке Orchestrator: связь переведена в верх черновика. Строгий прогон нашёл две подписи вплотную
к блоку: «the plan's path» и «product.changed». Колонки раздвинуты.

Чего Topic не берёт из «Что происходит», и почему:
- Устройство экрана (`:30-80`): шапка, разделитель 60 / 40, полоса агентов и её панели. Topic называет Mind map рядом с
  чатом и долю в шапке; раскладка экрана — деталь интерфейса, а не понятие, и место ей в снимках, не в тексте.
- Чат (`:82-134`): статусная строка, live summary Haiku, очередь сообщений, find. Общее с любой Session; Topic называет
  чат «Conversation with the advisor» и chip-ы узлов.
- Правила (`:169-173`): цепочка skills (`worfy:wayfinder`, `worfy:grilling`, `worfy:research`, `worfy:prototype`,
  `worfy:to-spec`) пересказана простыми словами в summary; имена skills Topic не называет.
- Таблица ответов `product_save` (`:180-188`): Topic говорит про Silent mode, остальные строки — детали.

**Утверждения и их источники.** `p.md` = `docs/features/product-session.md` на `33fc639e`. «UTH» — Under the hood.

| Что на схеме или в тексте | Источник |
|---|---|
| Session, которая советует Product owner-у вместо кода; раскладывает вопрос, спрашивает по одному, ищет факты, прототип, черновики Epic-ов, спорит, возражение на факте (summary, связь «asks, one at a time») | `p.md:3-4`, `:13-16` |
| Какие Epic-и и в каком порядке — решает владелец; Epic в очередь не ставит (summary, «you decide») | `p.md:15-16` |
| Открытие: Product Session в разделе Sessions sidebar-а и New Product Session в Command palette (summary, шаг 1) | `p.md:19-21` |
| Только Claude Code; всегда `opus`, старт с высшего effort; Eco mode не касается; смена модели отклоняется (шаг 1, «on opus», limits) | `p.md:21-22`, `:26-28`, `src/main/agent/session-settings.ts:81-95` |
| Экран: Mind map рядом с чатом «Conversation with the advisor»; доля в шапке (summary, «in the header») | `p.md:30-33`, `:43-44`, `:82` |
| Узлы: идея, вопрос, решение, возражение («ideas, questions, decisions, objections»; шаг 2) | `p.md:326-334` |
| Карта перерисовывается при изменении файлов темы; показывает тему последнего успешного вызова Mind map советника (шаг 2) | `p.md:340-342`, `:416` |
| Щелчок по chip-у под сообщением выделяет его узел (шаг 2) | `p.md:401-409` |
| Руками только двигать узлы и сворачивать ветки; текст узла — советника (шаг 2, «moves, folds») | `p.md:381-382` |
| Critic — Subagent `worfy:critic`, получает путь к плану без вердикта автора; зовётся, когда владелец просит («the plan's path», шаг 3) | `p.md:503-505`, `:514` |
| Review: вердикт, не больше трёх возражений с фактом, одна альтернатива; файл в `critic/` папки (шаг 3, «up to 3 objections», UTH) | `p.md:505-512` |
| Черновик Epic-а в `drafts/` темы; владелец принимает, Orchestrator переносит (шаг 4, «moves it», «for you to accept») | `p.md:172-173`, `:319` |
| Не меняет код, не берёт Ticket-ы, не запускает Autopilot (шаг 4, «changes no code») | `p.md:136` |
| `product_save` советника, Close или Archive Node-а дают сигнал сохранения worfy; в Full mode он просит Orchestrator сохранить файлы, отличные от main-ветки, docs PR-ом; пока Autopilot ведёт Orchestrator, ничего не шлётся (шаг 4, описание схемы, блок «Save signal», связи «product_save», «asks to save», «saves with a docs PR») | `p.md:176-177`, `:182-188`, `src/main/mcp/mind-map-server.ts:385` |
| Доля показывается, только когда у Project-а есть советы (summary, шаг 5) | `p.md:32-33`, `:530-531` |
| Доля «Advice accepted 3 of 5 · 60%»: узлы с `advice: true`, среди них идеи `worfy:product-ideas`, и возражения critic-а по строке `Owner decision:`; считает решения, а не качество (шаг 5, связи «advice nodes», «Owner decision») | `p.md:525-536`, `:540-545` |
| Node Session-а с `kind: 'product'`, а не новый Node; каждый старт читает вид (UTH) | `p.md:192-195` |
| Вид несёт guard PreToolUse, `WORFY_SESSION_KIND=product`, сервер Mind map и canvas-сервер, чей `autopilot_start` отказывает с причиной; rules hook печатает `product` вместо `orchestrator` (UTH, «kind product») | `p.md:142`, `:197-200`, `src/main/mcp/canvas-server.ts:301` |
| Guard fails closed, в любом permission mode; список отказов в shell (UTH, «fails closed») | `p.md:141`, `:145`, `:200-201` |
| Запись вне папки Product Session спрашивает, если только она не лежит ниже папки из списка «Product Session may also write here»; Session без человека отказывает; вне папки `.git`, папка данных worfy, `~/.claude` — отказ всегда, а сама папка пишется всегда; папка — `docs/product/` в Full, `<Workflow folder>/product/` в Silent (UTH) | `p.md:146-162` |
| Guard отвечает hook-у «пропустить» или «отказать»; спрашивает владельца сам guard («allow or deny», описание Flow) | `p.md:148-150`, `src/main/vendors/claude/options.ts:518-522` |
| Guard — не sandbox; запрещают только правила (limits) | `p.md:165-167` |
| `worfy-mind-map` — только у Product Session; tools `mind_map_*` и `product_save` («MCP server, Product Session only», «mind_map tools», «product_save») | `p.md:429-439` |
| main — единственный writer `mind-map.json`, проверяет весь файл, пишет по одному изменению на файл; drag, fold и Prettify идут через тот же writer по `product.layout` («the one writer», UTH) | `p.md:444-448`, `:478`, `src/main/ipc/product.ts:16` |
| Watch читает тему через 50 мс после последнего события и шлёт `product.changed` («Docs watch», «product.changed») | `p.md:455-456` |
| Области Flow: guard, сервер, SaveSignal, MindMapWriter и watch — в main; Mind map — в renderer; папка темы — в папке Product Session | `p.md:258`, `:261`, `:474-480`, `:311-321` |
| Карту рисует React Flow, Tree раскладывает ELK («React Flow; ELK lays out Tree») | `p.md:458` |
| Доля считается при каждом запросе и нигде не хранится (UTH) | `p.md:546` |
| Сохранение: main только читает git, сравнивает файлы под `docs/product` с main-веткой, ничего не коммитит («compares the files with main», UTH) | `p.md:220-226`, `:261` |
| В Silent mode `product_save` ничего не шлёт (limits) | `p.md:187` |
| `worfy:product-ideas` даёт от трёх до пяти идей (limits) | `p.md:523` |
| Файлы Under the hood | таблицы Implementation `p.md:252-277`, `:470-481`, `:556-563` |

Tokens автора: агенту не видны, не записаны.

## Раунд 2

Review round 1 (PR #3119) — REJECTED. Что исправлено, в EN и RU:

- high: русский текст Under the hood потерял «вне папки Product Session» перед записями, которые отклоняются всегда.
  Теперь он говорит то же, что EN: вне папки запись в `.git`, папку данных worfy или `~/.claude` отклоняется, а сама
  папка пишется всегда, в Silent mode тоже (`p.md:157-161`). После этого каждая строка `ru.json` сверена со своей
  строкой `en.json` на потерянное уточнение. Нашлась ещё одна: заметка docs watch потеряла «последнего» («after its
  last event»), исправлено.
- Guard отвечает «allow or deny», а владельца спрашивает сам (`options.ts:518-522`). Подпись связи и описание Flow
  исправлены.
- Сообщение о сохранении шлёт worfy, а не советник. На схеме появился блок «Save signal» (`machine`, код worfy): к нему
  идёт `product_save` советника, а от него — «asks to save» к Orchestrator-у. Close и Archive названы в его заметке.
  Описание схемы и шаг 4 говорят то же.
- `autopilot_start` у canvas-сервера есть и отказывает с причиной (`p.md:142`). Запись без вопроса идёт в любое место
  ниже папки из списка (`p.md:151-153`). Заметка советника — «changes no code» (`p.md:136`). Блок Critic ведёт на
  `skills-agents-and-hooks.md`, пока Topic-а `harness` нет.
- Сокращены первый абзац summary, шаг 4 и второй абзац Under the hood.

Подписи заново проверены тем же скриптом, для каждого шага и наведения на каждый блок, в EN и RU: exit 0. Касание
считается пересечением. Проверено: подпись против подписи, против каждого блока и каждой подписи области; кривая
против чужого блока; заметки.

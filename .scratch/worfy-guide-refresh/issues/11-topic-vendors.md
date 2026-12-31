# 11 — Новый Topic Vendors: Claude Code и Codex

Type: task
Status: done 2026-12-15T19:41Z
PR: #3113
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `harness` («uncovered: vendors.md»); находка `page-vendors` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`vendors.md` (322 строки) — функция Vendor: Session работает на агенте Claude Code или Codex. Ни один Topic не
называет её источником. Topic `sessions` упоминает Vendor-а одной строкой. Человек встречает функцию, когда
начинает Session и когда входит в Settings → Vendors.

Что на странице (строки на базовом commit-е):

- Два Vendor-а; Claude Code обязателен (`vendors.md:12`).
- «New session» открывает список «New session on»; Vendor по умолчанию — у Project-а (`vendors.md:17`).
- Orchestrator и Autopilot на Codex (`vendors.md:26`).
- Вход: Settings → Vendors, строка на Vendor (`vendors.md:35`); Vendor accounts — несколько аккаунтов одного Vendor-а
  (`:44`).
- Бейдж Vendor-а (`vendors.md:69`).
- Codex Session: чат (`:76`), запросы разрешений (`:105`), меню «/» (`:117`), Subagent-ы как отдельные threads
  (`:124`), Binding (`:141`), Harness в Codex (`:147`), чего у Codex Session нет — worfy ничего не эмулирует (`:153`).
- Limits по Vendor-ам (`vendors.md:159`); Codex Sessions на Canvas (`:163`); GitHub в Codex Session (`:168`); строка
  «Codex sign-in» в Health check (`:174`); MCP-серверы в Codex (`:187`); поиск по Codex threads (`:193`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/vendors/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts` (обе схемы, чтобы test мог их прочесть).
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец списка, прямо перед `skeleton`
   (spec, решение 4): `{ id: 'vendors', title: 'Vendors', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`). Ключ палитры не равен слову команды палитры и не отнимает у команды
   первое место (урок пилота).
3. **Простой уровень.** Что такое Vendor; выбор в «New session on» и Vendor по умолчанию у Project-а; вход в Settings
   → Vendors и Vendor accounts; бейдж; Orchestrator и Autopilot на Codex.
4. **Under the hood.** Одна граница (seam) для каждого агента в main; чего нет у Codex Session; Subagent-ы Codex;
   Limits по Vendor-ам; MCP и GitHub в Codex Session; строка Codex sign-in в Health check.
5. **Scene** — Project, Vendor по умолчанию, Session на Claude Code или Codex, вход в Settings → Vendors. **Flow** —
   путь «New session» с Vendor-ом до процесса агента. Цвета — существующие группы `scene-colours.ts`.
6. **`topic.json`.** Источник `vendors.md` — sha базы PR-а; `files` — главные файлы со страницы (раздел
   «Implementation», `vendors.md:253`).
7. Блок Map of worfy от Ticket-а 25 уже называет `vendors`: после этого PR он открывает Topic. Ссылки из Topic-а —
   только на Topic-и с origin/main (`sessions`, `harness`, `autopilot`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `vendors.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/11: Topic Vendors — Claude Code and Codex · - - · 9ee79b320352f013044734fe1cf778fa6d310744
- [ ] `topic.json` называет `vendors.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `vendors`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no vendors line · mac - · 9ee79b320352f013044734fe1cf778fa6d310744
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 9ee79b320352f013044734fe1cf778fa6d310744
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · 9ee79b320352f013044734fe1cf778fa6d310744
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [x] (вручную) Снимки Topic-а Vendors: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Vendors.
  - evidence: owner-check pass · 2026-12-31: Yes, in the trial Card of worfy-guided-acceptance/01 · mac dev · 17d054100

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/vendors/`
- `src/shared/guide/registry.ts`

## Итог

Новый Topic `vendors` по образцу `topics/terminal/`: `topic.json`, `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`,
`spec.ts`. Строка реестра стоит в конце `GUIDE_TOPICS`, прямо перед `skeleton`. Её ключи палитры: `codex`,
`chatgpt sign-in`, `vendor accounts`, `default vendor`. Ни один не равен слову или ключу команды палитры
(`src/renderer/palette/commands.ts`). `topic.json` называет `vendors.md` с sha базы PR-а `0ca05c7a`. После него страница
не менялась, и `node scripts/guide-lag.mjs` строки `vendors` не печатает (exit 0).

**Scene.** Три колонки по 232 единицы: Project и список «New session on»; Orchestrator, две Session-ы и Settings → Vendors;
Limits и два агента. Каждая Session стоит на одном уровне со своим агентом. Пять шагов проигрывателя: вход, выбор, Session-ы
обоих Vendor-ов, Orchestrator, Limits. Orchestrator ведёт на Topic `autopilot`, Session-ы и Limits ведут на `sessions`.
**Flow.** Путь «New session» с Vendor-ом: renderer → старт Session в main (проверка входа) → драйвер Vendor-а → процесс
агента; AgentEvents → Session → Session view, а `agent.capabilities` идёт обратно. Группы цветов взяты существующие:
Session-ы и агенты — `agents`, Orchestrator — `harness`, экраны и код worfy — `machine`, Project — `project`. Декоративных
стрелок нет: каждая стрелка — связь, которую называет страница.

**Геометрия подписей.** Для каждого шага и наведения на каждый блок обеих схем, на EN и RU, рамка подписи считалась по
`edgeShape` и `6.2 × символы + 14` (`LivingScene.tsx:55`). Проверено, что подписи не перекрывают друг друга и блоки, а
линии не проходят через чужие блоки. Скрипт одноразовый, в PR не входит.

**Объём.** Under the hood около 230 слов EN вместо ориентира 150: страница большая (322 строки), а Ticket просит в нём
seam, Codex Session без эмуляции, Subagent-ы, Limits, MCP, GitHub и Health check.

| Утверждение Topic-а | Источник |
|---|---|
| Vendor — производитель агента Session: Claude Code (Anthropic) или Codex (OpenAI) | `vendors.md:3-4` |
| Claude Code обязателен, Codex по желанию | `vendors.md:12-13` |
| Вход только по подписке; Codex — аккаунтом ChatGPT | `vendors.md:14-15` |
| «New session on»: Vendor по умолчанию первым; Vendor без входа неактивен, tooltip говорит почему | `vendors.md:17-20` |
| Vendor по умолчанию — Default vendor в Project settings, Claude Code, пока не выбран | `vendors.md:22-23` |
| Session от Ship ticket всегда на Claude Code; Session-ы обоих Vendor-ов в одном Project-е | `vendors.md:23-24` |
| Orchestrator на Vendor-е по умолчанию, со следующего старта; Autopilot ведёт Orchestrator на Codex; без одобренных hooks запуск отклоняется | `vendors.md:26-32` |
| Settings → Vendors: строка на Vendor-а; для Claude Code — `claude` в Terminal Node; ChatGPT для Codex | `vendors.md:35-40` |
| Вход Codex отменяется через 10 минут и при выходе | `vendors.md:38-39` |
| worfy не хранит tokens | `vendors.md:41-42` |
| Несколько аккаунтов — список, у каждого Sign in again | `vendors.md:44-47` |
| Бейдж на живом Node-е, в шапке, в rail; короткое имя `Claude`/`Codex` | `vendors.md:69-71`; `src/shared/vendors/vendor.ts:26` |
| Чат, очередь, Interrupt, Resume как у Claude Code | `vendors.md:76-78` |
| Карточка разрешения: четыре ответа Codex | `vendors.md:105-112` |
| «/»: `/compact`, `/review`, включённые skills Codex | `vendors.md:117-119` |
| Subagent-ы — threads Codex; их Node без транскрипта | `vendors.md:124-125`, `:137` |
| Дерево Subagent-ов каждые 5 секунд, недолгим процессом | `vendors.md:137-139` |
| Binding по тем же правилам, по командам thread-а | `vendors.md:141-143` |
| Hooks Harness-а Codex запускает сам после `/hooks` | `vendors.md:149`, `:153-154` |
| worfy ничего не эмулирует; разовые запросы только на Claude Code | `vendors.md:153-156` |
| Limits: раздел на Vendor-а; окна Claude Code 5 часов и 7 дней, окна плана Codex | `vendors.md:159-160` |
| Threads Codex из терминала в истории Session-ов | `vendors.md:163-164` |
| GH_TOKEN аккаунта `github.account` в окружении процесса Codex | `vendors.md:168-169` |
| Строка Codex sign-in в Health check некритична; нет её без Codex в сборке и без home Codex | `vendors.md:174-179` |
| worfy-canvas, worfy-browser и Integrations по HTTP на 127.0.0.1 | `vendors.md:181-184` |
| Чип MCP n/m без Turn off for this Session | `vendors.md:187-190` |
| In transcripts ищет и по threads Codex | `vendors.md:193-194` |
| Одна граница: драйвер на Vendor-а с одинаковыми частями; остальной worfy говорит типами worfy | `vendors.md:201-211` |
| Интерфейс читает capabilities, а не имя Vendor-а | `vendors.md:204-205` |
| Agent SDK импортирует только драйвер Claude Code | `vendors.md:223-224` |
| `codex app-server`, JSON-RPC, процесс на Session; схема каждого сообщения | `vendors.md:225-230` |
| Items Codex → AgentEvents | `vendors.md:231-233` |
| Очередь — своя у worfy | `vendors.md:238` |
| Закреплённый `@openai/codex` 0.166.0 | `vendors.md:241`; `package.json:43` |
| Поток New session: проверка входа частью account, старт на драйвере, AgentEvents в каждое окно, `agent.capabilities` | `vendors.md:279-282`; `src/main/agent/node-sessions.ts:264-284`; `src/shared/ipc/agent.ts:220` |

Каждый пункт «Что происходит» есть в Topic-е. Не взяты подробности, которых нет в списке Ticket-а: поток добавления
аккаунта (кнопки пока нет, `vendors.md:55-58`), pickers модели и effort, таблица статусов Subagent-ов, пресеты
разрешений, ссылка Getting started «Use Codex too», Windows. Находок high и med за этим Ticket-ом в `map.md` нет, кроме
`page-vendors`: она закрыта этим Topic-ом.

Снимки (пункт «вручную») не сделаны: по решению 2 spec-а их снимает владелец. Tokens автора не известны.

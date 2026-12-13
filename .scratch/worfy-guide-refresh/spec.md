# worfy-guide-refresh — Guide догоняет функции, которые появились или изменились после его Topic-ов

Status: ready-for-agent
Базовый commit: `12ac5c3c98a6b99e16fe0c53f711e1a7055a1af3` (origin/main на 2026-12-13)
Источник: просьба владельца 2026-12-13: «проведи проверку worfy guide, найди чего не хватает, добавь всё что с его последнего апдейта было добавлено или изменено». Grilling не было: owner попросил добавить всё.
Предыдущий Epic: `worfy-guide` ([spec.md](../worfy-guide/spec.md)), окно Guide и два языка — [ADR-0090](../../docs/adr/0090-guide-window-and-two-languages.md).
Ticket-ы: Epic `worfy-guide-refresh`, 25 Ticket-ов, нумерация с 01. Шапка — Type:/Status:/Blocked by:/Source:.

## Цель

Guide — короткая справка внутри приложения: один Topic на функцию, живая схема, короткий текст и свёрнутый
Under the hood (папка `src/renderer/guide/topics/<id>/`). Topic-и написаны в Epic-е `worfy-guide` к 2026-11-01.
С тех пор страницы `docs/features/` выросли на сотни commit-ов, и появилось около двадцати новых функций. Ни один
Topic о них не говорит. Epic приводит каждый Topic в соответствие с его страницами и добавляет Topic-и для крупных
функций, которых в Guide нет.

Страницы `docs/features/*.md` — источник правды. Topic сжимает свои страницы, а не пересказывает код.

## Аудит

Семь агентов `worfy:scout` (только чтение) на базовом commit-е. Каждый сравнил свои Topic-и (`en.json`) с
`git diff <sha Topic-а>..HEAD` их страниц. Ещё он прочитал страницы, у которых нет Topic-а. Ответ каждого агента —
секция по Topic-у: STALE (Topic говорит то, что страница изменила), MISSING с уровнем high, med или low (на странице
есть функция, которой нет в Topic-е), SCENE (схеме не хватает главного блока). Секции аудита:

| Секция | Topic-и и страницы |
|---|---|
| `sessions` | Topic `sessions`; страницы без Topic-а: assistant, orchestrator-modes, auto-approval, masking, product-session |
| `harness` | Topic `harness`; страницы без Topic-а: vendors, mcp-servers, claude-memory |
| `workflow`, `gate-and-github` | Topic-и `workflow`, `gate-and-github`; страницы без Topic-а: acceptance, evidence, human-review, changes, code-stories, pr-inbox |
| `projects` | Topic `projects`; страница human-review |
| `projects-uncovered` | страницы без Topic-а: integrations, schedules, limits-ledger, run-planning, project-panel |
| `window` | Topic-и `skeleton`, `the-window-and-your-data`; страницы без Topic-а: flight-recorder, updates, onboarding |
| `canvas` | Topic-и `autopilot`, `canvas`, `map-of-worfy`, `cards`, `browser`, `terminal`, `link` |

Каждая находка получила id (`sessions-H1`, `window-M2` и т. п.). Её адрес (Ticket или «отложено») записан в
[map.md](map.md). Каждая строка `docs/features/<page>.md:<line>` в Ticket-ах перечитана на базовом commit-е.
Исправления и отброшенные находки — в разделе «Сверка находок» ниже.

## Решения владельца, которые действуют

Из Epic-а `worfy-guide`, дословно там (раздел «Решения владельца»):

- Guide — визитная карточка продукта. Схемы анимированы и красивы, визуальную амбицию ради стоимости не режем.
  Reduced motion работает (Q6).
- EN и RU в одном PR, EN основной. Названия UI и технические термины в RU остаются по-английски (Q8, Q16, Q17).
- Объём текста судим по каждой функции, а не по лимиту слов. Ориентир: около 60 EN / 80 RU на простом уровне и
  около 150 EN / 200 RU в Under the hood (Q5).
- Глубина review `medium`. Каждое утверждение сверяется со страницей и кодом (Q10, Q19).
- Уроки пилота: ключ палитры никогда не равен слову команды; группы цветов — по
  `src/renderer/guide/scene-colours.ts`; положение означает принадлежность (Node внутри рамки, а не линия к ней);
  декоративных стрелок нет.

## Решения Orchestrator-а

1. **Страницы — источник правды.** Topic сжимает свои страницы. `topic.json` каждого тронутого Topic-а называет
   каждую страницу-источник с commit-ом, на котором Topic сверен: это база PR-а. После merge
   `node scripts/guide-lag.mjs` не называет этот Topic.
2. **Без локального Electron и e2e.** Снимки каждого Topic-а — пункт `(вручную)` для общей приёмки владельцем: обе
   темы, оба языка, reduced motion, Under the hood развёрнут. Агент их не снимает.
3. **Ссылки между Topic-ами.** Topic, обновлённый в волне 1, ссылается только на Topic-и, которые есть на origin/main.
   Ссылки на новые Topic-и ставит Ticket 23.
4. **Строка реестра.** Новый Topic добавляет свою строку в `GUIDE_TOPICS` в `src/shared/guide/registry.ts` в конец
   списка, прямо перед `skeleton`. Параллельные PR новых Topic-ов сталкиваются на этой строке. Orchestrator при merge
   в пакет сохраняет все строки.
5. **Общие файлы.** Кроме строки реестра, Ticket Topic-а не трогает общие файлы: `src/renderer/guide/content.ts`,
   `src/renderer/guide/scene-colours.ts`, папку `topics/map-of-worfy/`. Их трогают только Ticket-ы 23 и 25. Если
   схеме нужна новая группа цветов, Topic берёт существующую и пишет об этом в «Итог».
6. **Test-ы.** Существующие guide unit test-ы (`test/unit/guide-*.test.ts*`) покрывают каждый Topic через реестр.
   Ticket Topic-а добавляет test, только если у его схемы есть своё поведение. Запуск — `node
   scripts/vitest-electron.mjs <file>` для каждого guide test-файла. `pnpm lint` и `pnpm typecheck` — exit 0, `ci-ok`
   зелёный на head PR.
7. **Новый Topic** — папка с `topic.json`, `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx` и `spec.ts`, по образцу
   `src/renderer/guide/topics/terminal/`. `content.ts` подхватывает папку сам (`import.meta.glob`), его не правят.

## Отступления от плана Orchestrator-а

План разрешал сливать и делить Ticket-ы только ради правила «один PR — одна папка Topic-а». Ниже три отступления,
каждое с причиной.

- **Ticket 10 плана (cards, browser, terminal) разделён.** 10 — `cards`, 24 — `terminal`. У `browser` нет находок
  high и med (две low: `browser-L1`, `browser-L2`). Его sha и необязательные low переходят в Ticket 23, который и
  так трогает много папок. Причина: одна папка на PR.
- **Блоки Map of worfy для новых Topic-ов вынесены из Ticket-а 23 в Ticket 25, волна 1.** Причина — test
  `test/unit/guide-map.test.tsx:232-237`: у каждого Topic-а реестра (кроме Map и `devOnly`) должен быть блок на Map, а
  `SPEC_TOPICS` (`:36`) должен равняться набору Topic-ов блоков. Новый Topic без блока на Map сделал бы PR своего
  Ticket-а красным. Флаг `devOnly` тоже не обход: `test/unit/guide.test.tsx:89-90` требует, чтобы он был только у
  `skeleton`. Блок Map, чей Topic ещё не написан, ведёт на Full page (test `:270`, `:300`). Так уже было в Epic-е
  `worfy-guide`. Поэтому 25 ставит все двенадцать блоков заранее, а Ticket-ы 11–22 ждут его (`Blocked by: 25`).
- **sha Topic-ов `map-of-worfy` и `skeleton`.** Аудит не нашёл в них ничего устаревшего, но `guide-lag` показывает
  их отставание. `map-of-worfy` догоняет Ticket 25, потому что он и так правит эту папку. `skeleton` догоняет
  Ticket 23 (по плану это шло вместе с `canvas`).

Нумерация плана 01–23 сохранена, чтобы находки и Ticket-ы читались по плану. 24 и 25 добавлены в конец. Ticket 23
ждёт все остальные: 01–22, 24 и 25.

## Отставание Topic-ов на базовом commit-е

`node scripts/guide-lag.mjs` на `12ac5c3c9`, exit 0:

```
autopilot: docs/features/autopilot.md has 17 commits after cb75f5a9
autopilot: docs/features/autopilot-faults.md has 16 commits after cb75f5a9
autopilot: docs/features/autopilot-chat.md has 2 commits after cb75f5a9
browser: docs/features/browser.md has 3 commits after 244b3394
canvas: docs/features/canvas.md has 6 commits after e3c54550
canvas: docs/features/epic-frames.md has 11 commits after e3c54550
canvas: docs/features/focus-mode.md has 3 commits after e3c54550
cards: docs/features/cards.md has 8 commits after ee30655f
gate-and-github: docs/features/gate-and-github.md has 29 commits after 1c9d99c7
harness: docs/features/harness.md has 44 commits after 1745e4bb
harness: docs/features/skills-agents-and-hooks.md has 49 commits after 1745e4bb
link: docs/features/link.md has 12 commits after 9d967195
map-of-worfy: docs/features/epic-frames.md has 11 commits after e3c54550
projects: docs/features/projects.md has 52 commits after 59164fed
projects: docs/features/results.md has 4 commits after dce0e649
sessions: docs/features/sessions.md has 109 commits after 7f869dfe
sessions: docs/features/transcripts-and-usage.md has 35 commits after 6fb2efec
sessions: docs/features/work-track.md has 2 commits after 30e04050
skeleton: docs/features/app-shell.md has 50 commits after 8c6fc399
terminal: docs/features/terminal.md has 4 commits after d2ca34cf
the-window-and-your-data: docs/features/app-shell.md has 50 commits after 8c6fc399
the-window-and-your-data: docs/features/notifications.md has 8 commits after 9d967195
the-window-and-your-data: docs/features/storage-and-diagnostics.md has 23 commits after fc627df0
workflow: docs/features/workflow.md has 46 commits after 74d5ad8d
workflow: docs/features/epic-overview.md has 1 commit after 10f35c69
guide lag: 25 behind their pages, 0 translations behind (14 Topics checked)
```

Кто снимает каждую строку:

| Topic | Отставших страниц | Ticket |
|---|---|---|
| `sessions` | 3 | 01 |
| `harness` | 2 | 02 |
| `workflow` | 2 | 03 |
| `gate-and-github` | 1 | 04 |
| `the-window-and-your-data` | 3 | 05 |
| `autopilot` | 3 | 06 |
| `projects` | 2 | 07 |
| `canvas` | 3 | 08 |
| `link` | 1 | 09 |
| `cards` | 1 | 10 |
| `terminal` | 1 | 24 |
| `map-of-worfy` | 1 | 25 |
| `browser` | 1 | 23 |
| `skeleton` | 1 | 23 |

## Страницы без Topic-а

В `docs/features/` 47 страниц. 23 из них не названы ни в одном `topic.json`. `README.md` — оглавление, Topic-а у
него не будет. Остаются 22 страницы:

| Страница | Куда идёт | Ticket |
|---|---|---|
| `vendors.md` | новый Topic `vendors` | 11 |
| `integrations.md` | новый Topic `integrations` | 12 |
| `schedules.md` | новый Topic `schedules` | 13 |
| `assistant.md` | новый Topic `assistant` | 14 |
| `masking.md` | новый Topic `masking`; указатель из `sessions` | 15, 01 |
| `product-session.md` | новый Topic `product-session`; короткий шаг в `sessions` | 16, 01 |
| `code-stories.md` | новый Topic `code-stories` | 17 |
| `pr-inbox.md` | новый Topic `pull-requests` | 18 |
| `changes.md` | новый Topic `pull-requests` (вид Changes Ticket-а) | 18 |
| `evidence.md` | новый Topic `evidence-and-acceptance` | 19 |
| `acceptance.md` | новый Topic `evidence-and-acceptance` | 19 |
| `flight-recorder.md` | новый Topic `run-history` | 20 |
| `updates.md` | новый Topic `updates` | 21 |
| `onboarding.md` | новый Topic `getting-started` | 22 |
| `limits-ledger.md` | шаг и Under the hood в `sessions`; блок «Where the Limits went» в `run-history` | 01, 20 |
| `claude-memory.md` | шаг и Under the hood в `sessions`; одна строка в `harness` | 01, 02 |
| `mcp-servers.md` | шаг и Under the hood в `sessions` | 01 |
| `project-panel.md` | проверка и дополнение в `sessions` | 01 |
| `run-planning.md` | шаг и Under the hood в `autopilot` | 06 |
| `orchestrator-modes.md` | шаг и Under the hood в `autopilot` | 06 |
| `auto-approval.md` | Under the hood в `autopilot` | 06 |
| `human-review.md` | шаг в `projects` | 07 |

Ticket 23 проверяет, что после Epic-а без Topic-а остались только `README.md` и `concepts.md` (её покрывает Map of
worfy).

## Сверка находок

Строки страниц, которые аудит назвал неточно, исправлены в Ticket-ах на найденные на базовом commit-е:

- `sessions`: Limits по Vendor-ам — `transcripts-and-usage.md:326`, а не строка 3 этой страницы.
- `harness`: число skills на странице Skills — `skills-agents-and-hooks.md:13`, а не строка 10.
- `autopilot`: Run mode в окне Start Autopilot — `autopilot.md:28`. Проверка hooks перед стартом —
  `autopilot.md:168-174`, а не `:133-144`. Блок Guard — `flight-recorder.md:236-238`: в `autopilot.md` его нет.
- `projects`: вкладки «Project settings…» — `projects.md:445`; «Edit profile…» — `:493`; аккаунт в «Add project» —
  `:98`; переход списка в rail — `:344`, вид остаётся на экране — `:355`.
- `cards`: MCP-инструменты Codex по HTTP — `cards.md:275-277`.

Отброшено: этого нет в Topic-е, проверено `grep` по его `en.json` и `Scene.tsx`.

- `sessions`: цитата «Only a finished Session can be resumed» — такой строки в `sessions/en.json` нет. Остаток
  находки (`sessions-S3`: «worfy only reads the transcripts») остаётся.
- `the-window-and-your-data`: «Memory in the toolbar» — в Topic-е такой строки нет; подпись потока «figure in the
  version popover» верна. «a toast at the right edge» — тоже нет; «At most 3 toasts» по-прежнему верно
  (`notifications.md:74`). Место toast-ов в окне остаётся необязательной low-находкой `window-L4`.
- `the-window-and-your-data`: «уведомление Ticket-а ведёт на Pipeline board» — ни текст, ни схема Topic-а этого не
  говорят. Куда ведёт клик, входит в `window-S5` (список событий уведомлений).

## Готово, когда

- [ ] Каждая находка high и med из [map.md](map.md) закрыта Ticket-ом или в «Итог» Ticket-а сказано, почему нет.
- [ ] `node scripts/guide-lag.mjs` печатает `0 behind` (Ticket 23).
- [ ] У каждой страницы `docs/features/`, кроме `README.md` и `concepts.md`, есть Topic (Ticket 23).
- [ ] Каждый новый Topic открывается с Map of worfy и из Command palette (Ticket-ы 25 и 11–22).
- [ ] (вручную) Снимки всех тронутых Topic-ов (обе темы, оба языка, reduced motion, Under the hood развёрнут) — общая
  приёмка владельцем после волны 3. Как проверить: окно приложения, Help ▸ worfy Guide.

## Волны

Строка реестра `src/shared/guide/registry.ts` стоит в «Где в коде» каждого нового Topic-а (11–22). Поэтому
вычисленная ready Wave берёт из них по одному Ticket-у за раз. Orchestrator запускает их по именам параллельно и при
merge в пакет сохраняет все строки реестра (решение 4).

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 sessions | `src/renderer/guide/topics/sessions/` | нет | 1 |
| 02 harness | `src/renderer/guide/topics/harness/` | нет | 1 |
| 03 workflow | `src/renderer/guide/topics/workflow/` | нет | 1 |
| 04 gate-and-github | `src/renderer/guide/topics/gate-and-github/` | нет | 1 |
| 05 the-window-and-your-data | `src/renderer/guide/topics/the-window-and-your-data/` | нет | 1 |
| 06 autopilot | `src/renderer/guide/topics/autopilot/` | нет | 1 |
| 07 projects | `src/renderer/guide/topics/projects/` | нет | 1 |
| 08 canvas | `src/renderer/guide/topics/canvas/` | нет | 1 |
| 09 link | `src/renderer/guide/topics/link/` | нет | 1 |
| 10 cards | `src/renderer/guide/topics/cards/` | нет | 1 |
| 24 terminal | `src/renderer/guide/topics/terminal/` | нет | 1 |
| 25 Map: блоки новых Topic-ов | `src/renderer/guide/topics/map-of-worfy/`, `test/unit/guide-map.test.tsx` | нет | 1 |
| 11 vendors | `src/renderer/guide/topics/vendors/`, `src/shared/guide/registry.ts` | нет | 2 |
| 12 integrations | `src/renderer/guide/topics/integrations/`, `src/shared/guide/registry.ts` | нет | 2 |
| 13 schedules | `src/renderer/guide/topics/schedules/`, `src/shared/guide/registry.ts` | нет | 2 |
| 14 assistant | `src/renderer/guide/topics/assistant/`, `src/shared/guide/registry.ts` | нет | 2 |
| 15 masking | `src/renderer/guide/topics/masking/`, `src/shared/guide/registry.ts` | нет | 2 |
| 16 product-session | `src/renderer/guide/topics/product-session/`, `src/shared/guide/registry.ts` | нет | 2 |
| 17 code-stories | `src/renderer/guide/topics/code-stories/`, `src/shared/guide/registry.ts` | нет | 2 |
| 18 pull-requests | `src/renderer/guide/topics/pull-requests/`, `src/shared/guide/registry.ts` | нет | 2 |
| 19 evidence-and-acceptance | `src/renderer/guide/topics/evidence-and-acceptance/`, `src/shared/guide/registry.ts` | нет | 2 |
| 20 run-history | `src/renderer/guide/topics/run-history/`, `src/shared/guide/registry.ts` | нет | 2 |
| 21 updates | `src/renderer/guide/topics/updates/`, `src/shared/guide/registry.ts` | нет | 2 |
| 22 getting-started | `src/renderer/guide/topics/getting-started/`, `src/shared/guide/registry.ts` | нет | 2 |
| 23 ссылки, палитра, отставание 0 | `src/renderer/guide/topics/`, `src/shared/guide/registry.ts`, `docs/features/app-shell.md`, `docs/features/ru/app-shell.md` | нет | 3 |

## Соглашения для Ticket-ов этого Epic-а

- Ветка `worfy-guide-refresh/<NN>`.
- Глубина review `medium`. Reviewer сверяет каждое утверждение текста и каждую подпись схем со страницей и кодом.
- `## Итог` Topic-а: таблица «утверждение — источник `page.md:line`», как в `.scratch/worfy-guide/issues/13-topic-terminal.md`;
  находки high и med, которые Topic не взял, с причиной; tokens автора.
- Topic ссылается только на файлы, которые есть в репозитории: это проверяет `test/unit/guide-content.test.tsx`.

## Не в этом Epic-е

- Правка страниц `docs/features/`. Guide их только читает. Исключение — раздел Guide в `app-shell.md`, если он
  перечисляет Topic-и (Ticket 23). Расхождение страниц о числе skills (`harness.md:511` «Thirteen» против
  `skills-agents-and-hooks.md:13` «fifteen») Guide обходит: он чисел не называет.
- Контекстный «?» у элементов интерфейса и общий i18n.
- Снимки силами агента (решение 2).

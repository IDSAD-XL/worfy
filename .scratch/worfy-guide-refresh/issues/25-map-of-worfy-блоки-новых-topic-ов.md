# 25 — Map of worfy: блоки двенадцати новых Topic-ов до самих Topic-ов

Type: task
Status: done 2026-12-16T01:29Z
PR: #3103
Branch: worfy-guide-refresh/25
Blocked by: —
Source: [spec.md](../spec.md), раздел «Отступления от плана» (блоки Map вынесены из Ticket-а 23); находки `map-SC`, `map-none` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

План Orchestrator-а ставил блоки Map of worfy для новых Topic-ов в Ticket 23, после всех Topic-ов. Так нельзя:
`test/unit/guide-map.test.tsx:232-237` требует блок на Map у каждого Topic-а реестра, кроме Map и `devOnly`, а набор
Topic-ов блоков должен равняться `SPEC_TOPICS` (`:36`). PR нового Topic-а (Ticket-и 11–22) без блока был бы красным.
`devOnly` не обход: `test/unit/guide.test.tsx:89-90` разрешает его только `skeleton`.

Блок, чей Topic ещё не написан, ведёт на Full page на GitHub, а после merge Topic-а — на сам Topic
(`test/unit/guide-map.test.tsx:270`, `:300`). Так Epic `worfy-guide` поставил Map раньше Topic-ов (его spec, «Решено
без владельца»).

Аудит не нашёл в Map ничего устаревшего (`map-none`). Но `guide-lag` показывает отставание:
`map-of-worfy: docs/features/epic-frames.md has 11 commits after e3c54550`.

## Что делаем

1. **Блоки** в `src/renderer/guide/topics/map-of-worfy/spec.ts`, у каждого `topic:` и `page:` (Full page):

   | Блок → Topic | `page` |
   |---|---|
   | `vendors` | `docs/features/vendors.md` |
   | `integrations` | `docs/features/integrations.md` |
   | `schedules` | `docs/features/schedules.md` |
   | `assistant` | `docs/features/assistant.md` |
   | `masking` | `docs/features/masking.md` |
   | `product-session` | `docs/features/product-session.md` |
   | `code-stories` | `docs/features/code-stories.md` |
   | `pull-requests` | `docs/features/pr-inbox.md` |
   | `evidence-and-acceptance` | `docs/features/evidence.md` |
   | `run-history` | `docs/features/flight-recorder.md` |
   | `updates` | `docs/features/updates.md` |
   | `getting-started` | `docs/features/onboarding.md` |

   Id Topic-ов — ровно эти: их же берут Ticket-ы 11–22. Положение означает принадлежность (урок пилота): что Node,
   то внутри рамки Canvas; остальное — вне, в своих областях. Связи — только те, что говорит страница; декоративных
   нет. Группы цветов — существующие (`scene-colours.ts`). Плотность сейчас — 18 блоков в 1200×720; автор решает,
   как уместить ещё двенадцать без потери читаемости: например, полоса «Features» по краю или группировка, если
   отдельный блок на каждый не читается. Каждый Topic должен быть достижим с Map (test `:236`).
2. **Подписи** блоков и их `Note` в `en.json` и `ru.json` Map; название блока в RU равно EN (test `:58-60`). Текст
   Map держит свои проверки: summary начинается с «A Project lives on one Machine» (`:216-219`), «stored nowhere» — один
   раз (`:208-211`), один пункт limits (`:213`).
3. **Test.** В `test/unit/guide-map.test.tsx` `SPEC_TOPICS` (`:36`) получает двенадцать id. Других правок test-а нет.
4. **`topic.json` Map.** Источники `concepts.md` и `epic-frames.md` — sha базы PR-а (`map-none`).

Реестр `src/shared/guide/registry.ts` этот Ticket не трогает: строки добавляют Ticket-и 11–22.

## Готово, когда

- [ ] На Map есть блок для каждого из двенадцати Topic-ов; пока Topic не в реестре, клик открывает Full page (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx` exit 0 · mac - · da2dfa9deb1db1a73e90c4e5e054b353b3ede4be
- [ ] Map не говорит ничего, чему противоречат `concepts.md` и страницы новых блоков: reviewer сверил каждую подпись и связь.
- [ ] `topic.json` Map называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `map-of-worfy`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no map-of-worfy line · mac - · da2dfa9deb1db1a73e90c4e5e054b353b3ede4be
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · da2dfa9deb1db1a73e90c4e5e054b353b3ede4be
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Map of worfy: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Map of worfy.

## Тесты

`test/unit/guide-map.test.tsx` — правка `SPEC_TOPICS`. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/map-of-worfy/`
- `test/unit/guide-map.test.tsx`

## Итог

Map of worfy получила двенадцать блоков, по одному на Topic Ticket-ов 11–22, с `topic:` и `page:` из таблицы
«Что делаем». `viewBox` вырос с 976×690 до 976×900: ширина та же, иначе текст в колонке Guide (680 px) стал бы мельче.
Положение означает принадлежность:

- **Product Session** — внутри рамки Canvas: это Session Node. Terminal сдвинут вправо, на его место в нижнем ряду встала
  Product Session.
- **Run history, Schedule, Assistant** — в колонке NOT NODES под Autopilot и Limits: то, что работает на этой Machine рядом
  с Autopilot.
- **Остальные восемь** — в новой полосе «AROUND THE CANVAS» под рамкой Canvas, 4 колонки × 2 ряда: Getting started и
  Update (само приложение) в колонке Machine, затем Vendor, Integration, Masking (на чём идёт Session и что она получает),
  затем Pull requests, Code story, Evidence (вокруг готового изменения).

Связей новые блоки не получили. Страницы называют связи (Session → Vendor, Schedule → Session, Run history → Autopilot),
но в этой раскладке каждая такая линия пересекла бы чужой блок. Что с чем связано, говорят подписи блоков и четыре новых
шага проигрывателя (`step4`–`step7`). Цвета — существующие группы `scene-colours.ts`.

**Fallback на Full page.** Код Map уже его умел: `blockTarget` (`src/renderer/guide/scene/model.ts`) ведёт блок на `page`,
пока Topic не показан. Новый test `leads a block of a new Topic to its Full page while that Topic is not in the registry`
прячет двенадцать Topic-ов из реестра и проверяет `data-target="page"` и URL клика. Так test остаётся верным и после
Ticket-ов 11–22.

**Отступления от Ticket-а.**

- «Других правок test-а нет» не выполнимо. Список блоков (`has the blocks of the page`) перечисляет id всех блоков, его
  пришлось дополнить. Список колонки NOT NODES стал `assistant, autopilot, limits, runHistory, schedule`. Добавлены
  тесты: полоса AROUND THE CANVAS, двенадцать блоков с их Topic, page и шагом, fallback на Full page. Ни одна проверка не
  ослаблена: все списки остались точными.
- Вне «Где в коде» пришлось тронуть три файла, иначе test-ы были бы красными:
  - `docs/images/map-of-worfy-{light,dark}.svg` — их сравнивает `test/unit/map-of-worfy-svg.test.tsx`, они
    перегенерированы `node scripts/map-of-worfy-svg.mjs`;
  - `README.md` — `alt` картинки равен `scene.description` (тот же test);
  - `test/e2e/guide.spec.ts` — число блоков Map 17 → 29.
- `topic.json` называет только `concepts.md` и `epic-frames.md` (sha базы `0ca05c7a`), как просит Ticket. Подписи новых
  блоков опираются и на страницы новых Topic-ов, но они в источники Map не добавлены. Иначе проверка Ticket-а 23 «у
  каждой страницы есть Topic» засчитала бы им Map.

| Утверждение Map | Источник |
|---|---|
| Vendor: Claude Code или Codex, на нём идёт Session | `vendors.md:3` |
| Integration: аккаунт сервиса; Session получает инструменты Integration-ов, включённых её Project-ом | `integrations.md:3-5` |
| Masking: в тексте, который worfy отдаёт агенту, placeholder-ы на месте конфиденциальных значений | `masking.md:3-4` |
| Product Session советует владельцу вместо кода; это Session Node на Canvas | `product-session.md:3`, `:22-23` |
| Schedule запускает Session по времени, без человека, только на своей Machine | `schedules.md:3-6` |
| Assistant — свой агент worfy, один на Machine; замечает стоящую или ждущую работу; Node у него нет | `assistant.md:3`, `:7` |
| Run history — ход одного run-а Autopilot | `flight-recorder.md:3` |
| Pull requests: ваши открытые PR и запросы ревью к вам | `pr-inbox.md:3-4` |
| Code story: короткий рассказ о готовом изменении для того, кто отвечает за код | `code-stories.md:3` |
| Evidence: чем доказан пункт раздела «готово» Ticket-а | `evidence.md:3` |
| Getting started: шесть шагов от проверок First run до влитого Ticket-а Demo project | `concepts.md:106-108`, `onboarding.md:3-4` |
| Update заменяет Stable copy новой сборкой `main` вместе с Harness | `updates.md:3` |

Находок high и med за этим Ticket-ом нет: `map-SC` закрыт блоками, `map-none` — sha в `topic.json`.

Снимки (пункт «вручную») не сделаны: по решению 2 spec-а их снимает владелец. Tokens автора не известны.

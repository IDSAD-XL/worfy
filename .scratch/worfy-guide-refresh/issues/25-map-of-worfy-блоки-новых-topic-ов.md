# 25 — Map of worfy: блоки двенадцати новых Topic-ов до самих Topic-ов

Type: task
Status: claimed 2026-12-13T13:53Z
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
- [ ] Map не говорит ничего, чему противоречат `concepts.md` и страницы новых блоков: reviewer сверил каждую подпись и связь.
- [ ] `topic.json` Map называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `map-of-worfy`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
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

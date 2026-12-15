# 12 — Новый Topic Integrations: аккаунт сервиса, token на Machine, tools в Session

Type: task
Status: claimed 2026-12-13T14:10Z
Branch: worfy-guide-refresh/12
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `projects-uncovered` («uncovered: integrations.md»); находка `page-integrations` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`integrations.md` (349 строк) — Integration: один аккаунт одного сервиса (Jira и Confluence, Linear, Notion, Sentry,
GitHub, Figma или свой MCP server). worfy входит в него и держит token на этой Machine. Project включает Integration,
и Session-ы Project-а получают её tools как сервер worfy, не видя token (`integrations.md:3-6`). Ни один Topic не
называет страницу источником; `browser/en.json` говорит «integration» мимоходом.

Что на странице (строки на базовом commit-е):

- Каталог и «Add integration» (`integrations.md:17`, `:75`); «Add to claude.ai» (`:51`); строка из Claude plugins
  (`:97`).
- Раздел Project-а — вкладка Integrations в «Project settings…» (`integrations.md:122`); из Claude Code (`:155`);
  Settings → Integrations (`:169`).
- В Session (`integrations.md:179`): как tools доходят до Session-а. Чип «MCP n/m» остаётся в Topic-е `sessions`.
- В Autopilot (`:195`), в Health check (`:203`), на Linked machine (`:211`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/integrations/` по образцу `topics/terminal/`: `topic.json`,
   `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'integrations', title: 'Integrations', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Сервис → worfy держит token → Project включает → Session получает tools без token-а. Шаги:
   добавить из каталога; включить в Project-е; что видит Session; Health check.
4. **Under the hood.** Где хранится sign-in; сервер worfy между Session-ом и сервисом; Autopilot; Linked machine;
   «Add to claude.ai».
5. **Scene** — по цепочке из шага 3. **Flow** — путь вызова tool-а от Session до сервиса. Цвета — существующие группы.
6. **`topic.json`.** Источник `integrations.md` — sha базы PR-а; `files` — из раздела «Modules» (`integrations.md:291`).
7. Блок Map от Ticket-а 25 уже называет `integrations`. Ссылки — только на Topic-и с origin/main (`sessions`,
   `projects`, `autopilot`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `integrations.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `integrations.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `integrations`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Integrations: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Integrations.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/integrations/`
- `src/shared/guide/registry.ts`

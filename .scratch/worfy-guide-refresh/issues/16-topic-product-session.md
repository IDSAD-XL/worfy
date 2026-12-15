# 16 — Новый Topic Product Session: советник владельца, Mind map, critic

Type: task
Status: claimed 2026-12-15T19:15Z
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
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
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

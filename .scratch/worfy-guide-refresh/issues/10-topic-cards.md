# 10 — Topic Cards: Pinned Card, картинка Card, инструменты Codex по HTTP

Type: task
Status: claimed 2026-12-13T14:07Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `canvas` (Topic `cards`); находки `cards-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `cards` (`src/renderer/guide/topics/cards/`) сверен с `cards.md` на `ee30655f`. С тех пор у страницы 8
commit-ов. Прямо неверного нет. По плану Orchestrator-а этот Ticket шёл вместе с `browser` и `terminal`; они
разделены, чтобы на PR была одна папка Topic-а: `terminal` — Ticket 24, `browser` — Ticket 23 (spec, «Отступления
от плана»).

**Чего в Topic-е нет (med).**

- `cards-M1`. Pinned Card: Pin в деталях Card или «+» → Pin a Card в панели Project-а держит одну Card Project-а
  вкладкой Pinned Card — живой, с тем же Card API и правами. Linked machine ничего не закрепляет (`cards.md:69-71`).
- `cards-M2`. Картинка Card: Card — Result своего Project-а; плитка в панели Project-а и в Library показывает картинку,
  снятую со страницы без сети, где `data.set` ничего не пишет, а `ask` отвечает «canceled» (`cards.md:63-67`).
- `cards-M3`. Codex Session получает те же MCP-инструменты по HTTP на `127.0.0.1`, с token-ом на процесс
  (`WORFY_MCP_TOKEN`) (`cards.md:275-277`). Сейчас схема и Flow знают только Claude Code.

## Что делаем

1. **Простой уровень.** Шаг или строка summary — Pinned Card.
2. **Under the hood.** Картинка Card и её страница без сети; MCP-инструменты для Codex по HTTP с token-ом.
3. **Flow** — второй путь до `worfy-canvas`: Codex по HTTP. Scene — если нужно.
4. **`topic.json`.** Источник `cards.md` — sha базы PR-а.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `med` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет страницу с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `cards`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Cards: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Cards.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/cards/`

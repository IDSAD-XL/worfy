# 08 — Topic Canvas: двойной клик по рамке, строка агента, Returns, Archive одной Node

Type: task
Status: claimed 2026-12-13T14:04Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `canvas` (Topic `canvas`); находки `canvas-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `canvas` (`src/renderer/guide/topics/canvas/`) сверен с `canvas.md`, `epic-frames.md` и `focus-mode.md` на
`e3c54550`. С тех пор у них 6, 11 и 3 commit-а. Прямо неверного в Topic-е нет. Topic-и `map-of-worfy` и `skeleton`
этот Ticket не трогает: их sha догоняют Ticket-ы 25 и 23 (spec, «Отступления от плана»).

**Чего в Topic-е нет (high).**

- `canvas-H1`. Двойной клик по рамке Epic-а (шапка, колонки, пустое место, но не кнопки) открывает Epic overview на всю
  основную область; Esc или Back возвращает. То же с Done shelf. Двойной клик по пустому Canvas по-прежнему создаёт
  Note (`epic-frames.md:27-31`).

**Чего нет (med).**

- `canvas-M1`. Строка статуса агента на карточке Ticket-а: `Running pnpm test · 12 s`, `+1` при двух агентах
  (`epic-frames.md:35-38`).
- `canvas-M2`. Действие Returns в шапке рамки: popover `Returns · <epic>` считает возвраты Ticket-ов на более ранний
  Stage парами «from → to» (`epic-frames.md:43-47`).
- `canvas-M3`. Archive на Session Node архивирует её сразу, одним шагом ⌘Z. Node Product Session сама не архивируется
  никогда (`canvas.md:142-145`). Сейчас в limits только «archived after 24 h».

## Что делаем

1. **Простой уровень.** Шаг 2 — двойной клик по рамке и Epic overview; строка агента на карточке.
2. **Under the hood.** Returns; Archive одной Node и исключение Product Session — в limits рядом с 24 h.
3. **Scene** — подпись строки агента на Ticket-е по желанию. `test/unit/guide-canvas.test.tsx` проверяет плашку
   «Ready wave · N» над колонкой Level 1 и отсутствие связи от Ticket-а к Done shelf: это остаётся.
4. **`topic.json`.** Источники `canvas.md`, `epic-frames.md`, `focus-mode.md` — sha базы PR-а.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `high` и `med` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет три страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `canvas`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Canvas: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Canvas.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/canvas/`

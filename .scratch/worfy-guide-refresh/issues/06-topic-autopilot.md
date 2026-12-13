# 06 — Topic Autopilot: рестарт, отсчёт, Run mode, Orchestrator modes и Auto-approval

Type: task
Status: claimed 2026-12-13T13:53Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секции `canvas` (Topic `autopilot`) и `projects-uncovered`; находки `autopilot-*`, `page-run-planning`, `page-orchestrator-modes`, `page-auto-approval` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `autopilot` (`src/renderer/guide/topics/autopilot/`) сверен с `autopilot.md`, `autopilot-faults.md` и
`autopilot-chat.md` на `cb75f5a9`. С тех пор у них 17, 16 и 2 commit-а. Слов restart, quit и resume в `en.json` нет
вообще.

**Что Topic говорит неверно.**

- `autopilot-S1`. Шаг 2 схемы: «its permission requests and questions are refused». Отказ остаётся
  (`autopilot.md:188-189`), но режим Auto-approval Project-а (Off, Shadow, On) меняет судьбу запроса на разрешение
  (`autopilot.md:191`).

**Чего в Topic-е нет (high).**

- `autopilot-H1`. Рестарт приложения: выход ставит run на паузу, а не останавливает; при старте run продолжается сам в
  том же журнале. Если разрыв был больше часа назад или run уже продолжался дважды за час — строка
  `cut off by restart · 14:05` с Resume и Discard (`autopilot-faults.md:163-198`).
- `autopilot-H2`. Отсчёт над полем чата после ошибки API: `API error 529 (overloaded) · retry 2 of 5 in 4:12` с
  Retry now и Cancel (`autopilot-faults.md:37-70`); ожидание Limits (`autopilot-faults.md:10`).

**Чего нет (med).**

- `autopilot-M1`. Очередь Epic-ов во время run: Add to queue в меню ⋯ рамки Epic-а (`autopilot.md:152`); Epic
  пропускается с `waits-owner`, строка `Epic 3/3: billing · stopped: waits for owner` (`:135-142`); Start anyway при
  «Runs elsewhere» (`:54-57`).
- `autopilot-M2`. Строка статуса и чипы run: `Wave 2 · running`, `waiting for limits · resumes 14:20`,
  `outside start window · resumes 23:00` (`autopilot.md:110-121`).
- `autopilot-M3`. Что run оставляет владельцу: Resume Ask в Needs you панели Project-а с Resume или Discard,
  «Start again…», Dismiss, «Checked, include» для Ticket-а с unknown side effects (`autopilot.md:125-128`,
  `autopilot-faults.md:207`).
- `autopilot-M4`. Run mode (Fastest, Budget-aware, Start window) есть только в limits и files, в summary его нет
  (`autopilot.md:28`, `:252-254`).

**Страницы без Topic-а, которые идут сюда.**

- `page-run-planning`. Три Run mode (`run-planning.md:11-22`); окно Start Autopilot с выбором режима
  (`run-planning.md:27`); Start window (`:50-56`); Epic forecast перед run (`:118-128`).
- `page-orchestrator-modes`. Кнопка «Modes» под полем Orchestrator-а: Eco mode, Auto-approval, Auto-continue
  (`orchestrator-modes.md:1-8`, `:14`, `:28`, `:40`, `:57`); отсчёт в чате после ошибки API или Limits (`:107`).
- `page-auto-approval`. Off отказывает, как Session без человека; Shadow только пишет в журнал, что сделал бы; On
  следует policy: разрешить, отказать с подсказкой, отложить для владельца; решения — в журнале
  (`auto-approval.md:1-5`, `:11`, `:55`).

**Схема.** Схема не показывает run, который переживает рестарт. Блок или стрелка «Journal → checkpoint» —
по желанию автора.

## Что делаем

1. **Простой уровень.** Summary: Run mode и очередь Epic-ов. Шаги: окно Start Autopilot (Run mode, очередь, Epic
   forecast); Modes (Eco mode, Auto-approval, Auto-continue); рестарт и `cut off by restart`; отсчёт после ошибки API
   и Limits; что run оставляет в Needs you.
2. **Under the hood.** Auto-approval: Off, Shadow, On, policy и журнал; строка статуса и её чипы; журнал как
   checkpoint run-а; правила продолжения после рестарта.
3. **Scene** — шаг 2 по `autopilot-S1`; блок рестарта — по желанию. Flow — если меняется поток.
   `test/unit/guide-autopilot.test.tsx` требует одну группу цвета для блока с одним названием на обеих схемах.
4. **`topic.json`.** Источники `autopilot.md`, `autopilot-faults.md`, `autopilot-chat.md`, `run-planning.md`,
   `orchestrator-modes.md`, `auto-approval.md` — sha базы PR-а.
5. Ссылку на будущий Topic `run-history` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med` и `page` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет шесть страниц с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `autopilot`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Autopilot: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Autopilot.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/autopilot/`

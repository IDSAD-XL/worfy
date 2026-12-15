# 09 — Topic Link: Machines внизу rail, короткий обрыв, Acceptance и Schedules по связи

Type: task
Status: claimed 2026-12-13T14:06Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `canvas` (Topic `link`); находки `link-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `link` (`src/renderer/guide/topics/link/`) сверен с `link.md` на `9d967195`. С тех пор у страницы 12 commit-ов.

**Что Topic говорит неверно.**

- `link-S1`. Подпись схемы «Machines section — in the sidebar» и `step2` «The Machines section in the sidebar».
  «Machines» стоит внизу rail sidebar (`link.md:37`). На вкладке точка: янтарная, если у какой-то Machine
  «Certificate changed», иначе зелёная, если хоть одна онлайн (`link.md:141-142`).

**Чего в Topic-е нет (high).**

- `link-H1`. Короткий обрыв (меньше 10 s): окно продолжает с того же места, без перезагрузки. События нумеруются,
  последние 4 MiB хранятся, `link.continue`, epoch не меняется. Запись без ответа в момент обрыва меняет epoch и
  отвечает `<name> is unreachable` (`link.md:404-415`).

**Чего нет (med).**

- `link-M1`. Acceptance в окне Linked machine: очередь той Machine, Pass и Fail при Read only неактивны,
  `PC build: <build> (<name>)` (`link.md:320-327`). Schedules: только смотреть; создаются на своей Machine; при Full
  access можно Pause (`link.md:333-335`).
- `link-M2`. Results и Library показывают картинки той Machine через `results.file` (`link.md:343-347`).

## Что делаем

1. **Простой уровень.** Подпись и шаг 2 — по `link-S1`. Шаг 4 или summary — Acceptance и Schedules в окне Linked
   machine.
2. **Under the hood.** Короткий обрыв и epoch; картинки Results по связи.
3. **Scene** — подпись Machines. Flow — если меняется поток (`link.continue`).
4. **`topic.json`.** Источник `link.md` — sha базы PR-а.
5. Ссылки на будущие Topic-и `evidence-and-acceptance` и `schedules` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high` и `med` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет страницу с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `link`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Link: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Link.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/link/`

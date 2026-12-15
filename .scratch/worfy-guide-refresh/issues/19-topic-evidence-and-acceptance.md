# 19 — Новый Topic Evidence and Acceptance: доказательства пунктов и очередь проверок владельца

Type: task
Status: claimed 2026-12-15T19:24Z
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `workflow` («uncovered: evidence», «uncovered: acceptance»); находки `page-evidence`, `page-acceptance` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Две страницы без Topic-а, один путь пользователя: пункт Ticket-а доказан — или ждёт владельца.

`evidence.md` (383 строки) — Evidence: строка под пунктом done-раздела Ticket-а, которая говорит, что доказало пункт и
где проверено; worfy показывает состояние каждого пункта на карточке и в Focus mode. Ещё privacy check для Tickets
root публичного репозитория и снимки и клипы как Evidence (`evidence.md:3-9`).

`acceptance.md` (296 строк) — Acceptance: список проверок, которые ждут владельца во всех Project-ах Machine: ручные
пункты Ticket-ов, которые никто не доказал, и Ticket-ы, ждущие его решения. Вид Acceptance, Pass или Fail; решение
уходит Orchestrator-у текстом «Record owner check», skill `owner-check` пишет строку Evidence. Acceptance — не Stage
Human review (`acceptance.md:3-13`).

Что на страницах (строки на базовом commit-е):

- Строка Evidence (`evidence.md:15`), состояние пункта (`:49`), `ticket evidence` — единственный писатель (`:60`), кто
  пишет какую строку (`:80`), чип `Evidence n/m` на карточке (`:108`).
- Privacy check: что читает и находит (`evidence.md:173`, `:179`), картинки (`:195`), как исправить (`:219`), чего не
  ловит (`:223`).
- Снимки и клипы: когда пункту нужна картинка (`evidence.md:281`), клип и contact sheet (`:294`), в матрице (`:300`), в
  Results (`:307`).
- Вид Acceptance: где открывается (`acceptance.md:18`), Linked machine (`:101`); очередь: что ждёт владельца (`:165`),
  отметка «Sent» (`:190`); Stable copy — есть ли изменение в копии владельца (`:237`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/evidence-and-acceptance/` по образцу `topics/terminal/`:
   `topic.json`, `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'evidence-and-acceptance', title: 'Evidence and Acceptance', keys: [...] }`. `title` равен `title` в
   `en.json` (`test/unit/guide-content.test.tsx:43`). Есть View button и команда «Acceptance»: ключ не равен слову
   команды.
3. **Простой уровень.** Пункт → строка Evidence → чип на карточке; ручной пункт → Acceptance → Pass или Fail →
   Orchestrator → `owner-check`. Шаги: строка и её состояние; матрица; Acceptance и Stable copy; снимки как Evidence.
4. **Under the hood.** `ticket evidence` — единственный писатель; кто пишет какую строку; privacy check и чего он не
   ловит; worfy сам ничего не пишет в Ticket (ADR-0002).
5. **Scene** — Ticket с пунктами, Evidence, карточка, Acceptance, owner, Orchestrator. **Flow** — чтение done-раздела
   → очередь в main → вид. Цвета — существующие группы.
6. **`topic.json`.** Источники `evidence.md`, `acceptance.md` — sha базы PR-а; `files` — из их разделов «Implementation».
7. Блок Map от Ticket-а 25 уже называет `evidence-and-acceptance`. Ссылки — только на Topic-и с origin/main
   (`workflow`, `gate-and-github`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат `evidence.md` и `acceptance.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `evidence-and-acceptance`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Evidence and Acceptance: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Evidence and Acceptance.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/evidence-and-acceptance/`
- `src/shared/guide/registry.ts`

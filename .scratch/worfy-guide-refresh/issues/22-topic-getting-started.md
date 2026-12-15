# 22 — Новый Topic Getting started: First run, Welcome, панель шести шагов, Demo project

Type: task
Status: claimed 2026-12-15T19:35Z
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `window` («uncovered: onboarding.md»); находка `page-onboarding` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`onboarding.md` (476 строк) — путь от свежей установки до одного слитого Ticket-а, три части: First run (проверки
Machine и действия, которые чинят найденное), Getting started (шесть шагов в панели справа вверху окна), Demo project
(маленький Project для этих шагов) (`onboarding.md:3-5`). В Epic-е `worfy-guide` страница своего Topic-а не получила;
теперь owner просит добавить всё. Topic `skeleton` ссылается на Getting started и First run, но сам путь не описан
нигде.

Что на странице (строки на базовом commit-е):

- First run: когда открывается сам (`onboarding.md:14`), другие входы (`:31`), страница «Welcome to worfy» для нового
  пользователя (`:19`, `:38`), страница «Meet Assistant» (`:43`), проверки и их порядок (`:50`, `:57`), Fix (`:62`),
  действия (`:91`); проверки только читают, действия всегда спрашивают (`:150`).
- Getting started: слой панели (`onboarding.md:199`), свёрнутая — пилюля «Getting started · n/6» (`:204-205`), новый и
  старый пользователь (`:209`), шаги (`:226`), кольцо на следующей кнопке (`:247`), подсказки (`:259`), «Done» (`:276`),
  ссылка «worfy Guide» (`:279`), Skip и возврат (`:282`).
- Demo project: маленький todo CLI в локальном git, без GitHub, один Epic `todo` и один Ticket `01`; агенты в нём
  работают по-настоящему и тратят usage пользователя (`onboarding.md:346-349`); создание (`:352`), чем отличается от
  другого Project-а (`:379`), стоимость (`:387`), удаление (`:392`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/getting-started/` по образцу `topics/terminal/`: `topic.json`,
   `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'getting-started', title: 'Getting started', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`). Есть команда палитры «First-run checks»: ключ не равен слову команды и не
   отнимает у неё первое место.
3. **Простой уровень.** First run → Welcome → Getting started (шесть шагов) → Demo project → первый слитый Ticket.
   Шаги: проверки и Fix; панель и пилюля n/6; Demo project и его стоимость; Skip и возврат.
4. **Under the hood.** Проверки только читают, действия спрашивают; окружение проверок — то же, что у агентов; шаги
   отмечаются по фактам, а не по кликам; Demo project в Full mode без GitHub; удаление Demo project.
5. **Scene** — First run, панель Getting started, Demo project, Ticket `01`. **Flow** — факты → шаги панели. Цвета —
   существующие группы.
6. **`topic.json`.** Источник `onboarding.md` — sha базы PR-а; `files` — из разделов «Implementation».
7. Блок Map от Ticket-а 25 уже называет `getting-started`. Ссылки — только на Topic-и с origin/main (`projects`,
   `harness`, `workflow`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `onboarding.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `onboarding.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `getting-started`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Getting started: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Getting started.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/getting-started/`
- `src/shared/guide/registry.ts`

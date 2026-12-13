# 13 — Новый Topic Schedules: правило запуска и scheduled run

Type: task
Status: open
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `projects-uncovered` («uncovered: schedules.md»); находка `page-schedules` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`schedules.md` (352 строки) — Schedule: правило, какую Session запустить, в каком Project-е, на каком Vendor-е и
модели, с каким prompt-ом, с повтором или на одну дату. Каждый запуск — scheduled run без человека, в своём git
worktree. Schedule существует только после Accept пользователя (`schedules.md:5`). Topic `sessions` называет Schedules
один раз, как источник Asks.

Что на странице (строки на базовом commit-е):

- Где видно: кнопка вида Schedules с бейджем, Needs you панели Project-а (`schedules.md:14-21`).
- Вид Schedules и состояния: Active, Needs Accept, пауза (`schedules.md:25`, `:38-49`); редактор (`:54`); создание из
  чата Assistant-а (`:78`); правило и часовой пояс (`:86`).
- Согласие: Accept записывает отпечаток, и изменение prompt-а, Project-а, Vendor-а или модели снова требует Accept
  (`schedules.md:98`, `:143`).
- Пороги Limits (`schedules.md:105`); история (`:117`).
- Scheduled run: что делает (`schedules.md:181`); push ждёт владельца (`:203`); время (`:222`); идёт только пока
  worfy открыт и Machine не спит (`:235`); рестарт (`:242`); пауза после трёх неудачных run-ов (`:251`); Linked
  machine (`:287`); Windows (`:296`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/schedules/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'schedules', title: 'Schedules', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Schedule → Accept → scheduled run в своём worktree → Needs you. Шаги: создать (редактор или
   чат Assistant-а); Accept и почему изменение требует нового; run и где его видно; пауза после трёх неудач.
4. **Under the hood.** Отпечаток согласия; даты считает worfy, не модель; пороги Limits; run только при открытом worfy
   и бодрствующей Machine; push ждёт владельца; Linked machine.
5. **Scene** — Schedule, Accept, run, worktree, Needs you. **Flow** — планировщик main → запуск Session-а. Цвета —
   существующие группы.
6. **`topic.json`.** Источник `schedules.md` — sha базы PR-а; `files` — из разделов «Implementation» (`schedules.md:154`, `:331`).
7. Блок Map от Ticket-а 25 уже называет `schedules`. Ссылки — только на Topic-и с origin/main. Ссылку на будущий
   `assistant` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `schedules.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `schedules.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `schedules`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Schedules: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Schedules.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/schedules/`
- `src/shared/guide/registry.ts`

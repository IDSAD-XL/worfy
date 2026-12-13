# 04 — Topic Gate and GitHub: красный main, чипы из PR inbox, GitHub access, Failure records, очередь gate

Type: task
Status: claimed 2026-12-13T13:53Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `gate-and-github`; находки `gate-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `gate-and-github` (`src/renderer/guide/topics/gate-and-github/`) сверен с `gate-and-github.md` на `1c9d99c7`.
С тех пор у страницы 29 commit-ов.

**Что Topic говорит неверно.**

- `gate-S1`. `step5`: «Gate full… the final CI check and the review mark on the PR». Строка верна, но неполна: красный
  main держит merge. `land` ставит на паузу PR с кодом, пока последний push run main красный. Проходят только fix,
  revert или PR только с документами. Причина называет виновный PR и срок fix-forward в один час
  (`gate-and-github.md:203`).
- `gate-S2`. `step4` знает чипы PR, CI и review. На странице 11 видов чипов, среди них `gate: no data`,
  `gh unavailable`, `GitHub sign-in` с «Open Health check», `in %TEMP%`, open threads, `changes requested`,
  approvals (`gate-and-github.md:601-612`).

**Чего в Topic-е нет (high).**

- `gate-H1`. Чипы из PR inbox: `N open threads`, `changes requested`, `1/2 approvals` (`gate-and-github.md:610-612`,
  `:687`, `:702-705`). Место: summary, шаг и подпись чипов Ticket-а.

**Чего нет (med).**

- `gate-M1`. Чип `GitHub sign-in` (`gate-and-github.md:655-658`) и строка GitHub access в Health check: чей token
  берёт gh для Project-а (`:7`, раздел `:834`).
- `gate-M2`. Failure records: красный run оставляет запись на каждый упавший test, `gate-failures` классифицирует и
  перезапускает, записи живут 60 дней и чистятся от личных данных (`gate-and-github.md:411`, `:439`, `:507`).
  Больше для разработчика: место — Under the hood.
- `gate-M3`. Очередь gate между Machine-ами: «Process gate queue» в меню Project-а и в Command palette, уведомление
  о PR, который ждёт больше часа (`gate-and-github.md:305-323`).

**Схема.** `gate-SC`: блок «PR inbox», из которого идут чипы threads и approvals. Можно добавить стрелку от `land`
(merge) к GitHub. Остальное верно.

## Что делаем

1. **Простой уровень.** Шаг 4 — полный набор чипов (группами, не таблицей). Шаг 5 — красный main держит merge.
   Новый шаг — очередь gate между Machine-ами.
2. **Under the hood.** GitHub access и чип `GitHub sign-in`; Failure records и `gate-failures`.
3. **Scene** — по `gate-SC`. Цвета — существующие группы.
4. **`topic.json`.** Источник `gate-and-github.md` — sha базы PR-а.
5. Ссылку на будущий Topic `pull-requests` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med` и `scene` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет страницу с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `gate-and-github`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Gate and GitHub: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Gate and GitHub.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/gate-and-github/`

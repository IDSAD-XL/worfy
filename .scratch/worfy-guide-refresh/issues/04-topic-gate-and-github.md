# 04 — Topic Gate and GitHub: красный main, чипы из PR inbox, GitHub access, Failure records, очередь gate

Type: task
Status: done 2026-12-16T01:29Z
PR: #3099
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

## Итог

Topic `gate-and-github` сверен с `docs/features/gate-and-github.md` на `0ca05c7a` (база PR-а); `topic.json` называет этот
sha, `node scripts/guide-lag.mjs` (exit 0) больше не называет Topic. Правки только в папке Topic-а.

- `gate-S1`: шаг 6 (бывший 5) — что нужно для merge по Profile, и что `land` держит каждый PR с кодом, пока последний push
  run main красный; проходят fix, его revert и PR-ы только с документами; причина называет виновный PR и срок: час на
  fix forward, потом revert.
- `gate-S2`: chip-ы группами. Шаг 2 — chip-ы worktree на Ticket-е и Session: `gate green`, `gate red`, `gate unverified`,
  `gate: no data` и `in %TEMP%` на Windows. Шаг 4 — PR, CI, VERIFIED/REJECTED, `gh unavailable`, `GitHub sign-in` с
  Open Health check.
- `gate-H1`: summary, новый шаг 5 и подпись chip-ов Ticket-а — `N open threads`, `changes requested`, `1/2 approvals` из
  PR inbox; клик открывает вид Pull requests на первом PR-е, который ждёт.
- `gate-M1`: Under the hood, третий абзац — чей token берёт gh для Project-а, строка GitHub access в Settings → Health,
  `GitHub sign-in` и `Use <login>`.
- `gate-M2`: Under the hood, четвёртый абзац — failure records и `gate-failures`; 60 дней — в ограничениях.
- `gate-M3`: новый шаг 7 — очередь gate между Machine-ами, Process gate queue в меню Project-а и Command palette,
  уведомление через час; интервал чтения — в ограничениях.
- `gate-SC`: в схеме блок PR inbox (группа `machine`, как остальной код worfy; ведёт на страницу `pr-inbox.md`, пока
  Topic-а нет) со связями GitHub → PR inbox → Ticket, и блок `land` (группа `harness`, как Gate) со связью `land` → GitHub.
  Новых групп цветов нет. `viewBox` схемы — 1016×494.
- Сверх аудита: поток данных Under the hood говорил «useChecks … every 10 s in focus». Страница теперь говорит о подписке
  `checks.watch` и повторном чтении в main раз в 30 s; поток, его подписи и строки таблицы файлов исправлены.
- Не сделано: low-находки `gate-L1` (действие Open PR) и `gate-L2` (Stop hook на Codex сначала гоняет `fast`) —
  необязательные, Topic им не противоречит. Ключи палитры (`registry.ts`) не тронуты: файл вне «Где в коде».
- Снимки (вручную) не сняты: по решению 2 spec-а их снимает владелец после волны 3. Число потраченных token-ов агенту не
  известно.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med` и `scene` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/04: the Topic Gate and GitHub catches up with its page · - - · 1725068b391be87620e45b1f9862306e67da4c47
- [ ] `topic.json` называет страницу с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `gate-and-github`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, gate-and-github not named · mac - · 1725068b391be87620e45b1f9862306e67da4c47
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 1725068b391be87620e45b1f9862306e67da4c47
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-*.test.ts(x)` (10 files) exit 0, `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 1725068b391be87620e45b1f9862306e67da4c47
- [ ] (вручную) Снимки Topic-а Gate and GitHub: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Gate and GitHub.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/gate-and-github/`

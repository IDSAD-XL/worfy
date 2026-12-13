# 03 — Topic Workflow: Needs attention, правила Wave, строка агента и действия карточки

Type: task
Status: claimed 2026-12-13T13:53Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `workflow`; находки `workflow-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `workflow` (`src/renderer/guide/topics/workflow/`) сверен с `workflow.md` на `74d5ad8d` и с `epic-overview.md`
на `10f35c69`. С тех пор у них 46 и 1 commit. Единственный commit `epic-overview.md` — тот, что писал Topic: там
ничего не устарело (`epic-overview.md:8-30`).

**Что Topic говорит неверно.**

- `workflow-S1`. `step1`: «Done Tickets fold into the Done column; the others stand in levels by dependency». Есть ещё
  колонка `Needs attention`: «Blocked by» не список, пуст или отсутствует, blocker вне Epic-а, цикл
  (`workflow.md:83-84`).
- `workflow-S2`. `step2` и подпись `waveNote`: «whose files no other Ticket holds, form the ready Wave». Теперь Ticket
  без «Blocked by» или с пустым не входит в Wave; blocker должен быть done в checkout, не только в ветке; Ticket, чью
  ветку worktree не удалось прочитать, не входит (`workflow.md:116-125`).
- `workflow-S3`. Binding: summary и `step5` — «launch, ticket claim, branch, or your drop». Сигналов семь, от
  сильного: ручной drop, запуск worfy, последний `ticket claim`, `/epic-wave`, ветка или папка worktree,
  `/ship-ticket`, первый путь Ticket-а в задаче Subagent-а (`workflow.md:607-616`). Низкий приоритет.

**Чего в Topic-е нет (high).**

- `workflow-H1`. Строка статуса агента на карточке: что он делает и сколько длится шаг, `Running pnpm test · 12 s`
  (`workflow.md:21-22`, `:32`).
- `workflow-H2`. Действия карточки: Changes открывает изменения Ticket-а на всё окно, всегда активно, на Linked machine
  только чтение (`workflow.md:140`); Resolve conflicts, Fix checks, Address comments — когда PR этого требует
  (`:141`).

**Чего нет (med).**

- `workflow-M1`. Stage-и Release (ждёт tag или опубликованную версию строк `Release:`), Check `<name>`, Deploy
  (`workflow.md:384-387`); чип `Repo:` у Ticket-а над несколькими репозиториями (`:16`).
- `workflow-M2`. Чип Evidence на карточке и матрица «Evidence · n of m» над текстом Ticket-а (`workflow.md:52-53`,
  `:64-65`); вид Acceptance для ручных пунктов (`:113`). Подробно — будущий Topic `evidence-and-acceptance` (Ticket 19).
- `workflow-M3`. Ячейка Approvals на Human review (`workflow.md:404`) и `Waits: team · 1/2 approvals` на доске
  (`gate-and-github.md:705`); бейджи review threads (`gate-and-github.md:610`).

**Схема.** `workflow-SC`: схема верна. На карточке Ticket-а можно добавить подпись строки агента и кнопку Changes;
главного блока не хватает.

## Что делаем

1. **Простой уровень.** Шаги 1, 2, 5 — по `workflow-S1..S3`. Новый шаг: карточка Ticket-а — строка агента, чипы
   (Evidence, Approvals), действия Changes, Resolve conflicts, Fix checks, Address comments.
2. **Under the hood.** Правила ready Wave полностью; `Needs attention`; Stage-и Release, Check, Deploy; Binding —
   семь сигналов списком.
3. **Scene** — по `workflow-SC`. Flow — только если новые части меняют поток данных.
4. **`topic.json`.** Источники `workflow.md`, `epic-overview.md` — sha базы PR-а.
5. `test/unit/guide-content.test.tsx:108` требует ключ `epic overview` у `workflow` — он остаётся. Ссылку на
   `evidence-and-acceptance` и `pull-requests` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med` и `scene` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `workflow`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Workflow: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Workflow.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/workflow/`

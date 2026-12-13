# 10 — Правило памяти Assistant-а одного Project-а не прячет items другого

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S23-M7

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `171ecb27b` dislike item-а в окне Assistant-а пишет правило памяти duty (обязанности Assistant-а, которая
показала item): эта duty больше не показывает items с тем же Project-ом, source и kind
(`src/main/assistant/duties/duties.ts:273` ищет правило, `:374` прячет по нему). Окно (`view`,
`src/main/assistant/window/view.ts:355`) выводит спрятанное правилом под «hidden by rule» (`hidden`, `:416`), и решает,
какое правило прячет item, `ruleHides` (`:223`): та же duty, тот же `projectId`, тот же source и kind.

Выживший mutant S23-M7: `&& rule.projectId === item.projectId` убрано. Правило, сделанное для Project-а A, выводит
под «hidden by rule» items Project-а B той же duty/source/kind, хотя duty их показывает (`duties.ts:374` сравнивает
Project). Человек видит item Project-а B и среди ждущих, и среди спрятанных. Test «a dislike writes a rule of the duty»
(`test/unit/assistant-window.test.ts:399`) берёт один Project.

## Что делаем

Добавить test в `test/unit/assistant-window.test.ts`, блок «like and dislike» (`:380`), рядом с `:399` и по его
образцу.

1. В `beforeEach` блока (`:383`) уже есть item Slack Project-а `SHOP` (`slack()`, `:119`). Тот же event Slack, но
   Project-а `MOBILE` (`:38`; `event(...)`, `:102`, с `projectId: MOBILE` и своим id сообщения), — `w.core.ingest`.
2. Dislike item-а `SHOP` (`w.window.rate({ kind: 'item', id }, 'dislike')`).
3. `w.window.view()`: `hidden` — ровно item `SHOP`; item `MOBILE` в `items`, не в `hidden`.

С mutant-ом item `MOBILE` и в `hidden`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/assistant-window.test.ts`: с mutant-ом «`&& rule.projectId === item.projectId` убрано»
      (`src/main/assistant/window/view.ts:223`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts`), снимает mutant
      (`git checkout -- src/main/assistant/window/view.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts` exit 1 with mutant S23-M7 (rule.projectId check dropped in ruleHides), exit 0 without it · mac - · 64c9159a2dff7be15e93733b72be500b27e4203e
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts` exit 0, 76 passed, no existing test changed · mac - · 64c9159a2dff7be15e93733b72be500b27e4203e
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0; `pnpm typecheck` exit 0 · mac - · 64c9159a2dff7be15e93733b72be500b27e4203e

## Тесты

- `test/unit/assistant-window.test.ts` — критерий 1 (extend: блок «like and dislike», `:380`; образец `:399`)

## Где в коде

- `src/main/assistant/window/view.ts` — `ruleHides` (`:223`), `view` (`:355`), список `hidden` (`:416`).
- `src/main/assistant/duties/duties.ts` — правило при dislike (`:273`), item, спрятанный правилом (`:374`).
- `test/unit/assistant-window.test.ts` — `SHOP` и `MOBILE` (`:37`–`:38`), `event` (`:102`), `slack` (`:119`), блок «like and dislike» (`:380`), test dislike (`:399`).

## Итог

- Новый test в `test/unit/assistant-window.test.ts`, блок «like and dislike», сразу после test-а dislike: «a dislike
  rule of one Project hides nothing of another…» (`:409`). Тот же event Slack, но Project-а `MOBILE` и с id
  `C1/2`; dislike item-а `SHOP`; в `hidden` — ровно item `SHOP` с его правилом, в `items` — ровно item `MOBILE`.
- Код верен и сейчас: правки в `src/main/assistant/window/view.ts` и `src/main/assistant/duties/duties.ts` нет.
  Существующие test-ы не тронуты; файл — 76 passed, exit 0.
- Mutant S23-M7 (`&& rule.projectId === item.projectId` убрано в `ruleHides`, `view.ts:223`) — exit 1, красный только
  новый test. Снят `git checkout -- src/main/assistant/window/view.ts`.
- Второй mutant сверх Ticket-а: то же сравнение Project-а убрано в `duties.ts:374` (duty прячет item по правилу
  чужого Project-а) — exit 1, красный только новый test: item `MOBILE` пропадает из `items`.
- `pnpm lint` — exit 0, `pnpm typecheck` — exit 0. Gate по брифу не запускался.

# 04 — Snooze item-а Assistant переживает новое событие того же subject

Type: task
Status: done 2026-12-13T06:29Z
PR: #2927
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M5

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `9bd6ece6f` ядро внимания Assistant (список того, что ждёт человека: item-ы по subject-ам — Session, Run,
PR) принимает события так:

- `src/main/assistant/core/attention-core.ts:185` — `ingest`. На `:193` зовёт `settle(file, subject, 'stale')`: событие
  на subject кончает его ожидаемое условие, и открытый item «ничего не случилось» (item с `condition`) становится `stale`.
- `:354` — `settle`. `:362` пропускает при `stale` item-ы без `condition`: обычные item-ы событий не трогаются.
- `:214` — событие того же дня склеивается с item-ом; `seen`, `closed` и `stale` снова становятся `new`, `dismissed` и
  `snoozed` остаются как были. Открытые состояния — `new`, `seen`, `snoozed` (`OPEN_STATES`,
  `src/shared/assistant/attention.ts:42`).

Выживший mutant: убрано `(state === 'stale' && item.condition === undefined)` (`:362`). Test-ы остаются зелёными:
test `test/unit/assistant-attention-core.test.ts:88` берёт `seen` (он и так становится `new`) и `dismissed` (он не
открыт, `settle` его не трогает). С таким кодом новое событие делает `stale` любой открытый item subject-а: snoozed item
становится `stale`, склейка делает его `new`, и отложенный человеком вопрос снова поднимается. Открытый item прошлого дня
от события нового дня тоже становится `stale` и пропадает из открытых.

## Что делаем

Добавить test-ы в `test/unit/assistant-attention-core.test.ts`, рядом с `:88`:

1. Item того же subject-а отложен (`core.mark(PROJECT, id, 'snoozed')`), потом `ingest` нового события того же
   subject-а в тот же день (`waits(1, 'r2')`): state остаётся `snoozed`.
2. Item в `new` вчера; событие того же subject-а сегодня даёт новый item, а вчерашний остаётся `new`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/unit/assistant-attention-core.test.ts`: с mutant-ом «убрать
      `(state === 'stale' && item.condition === undefined)`» (`src/main/assistant/core/attention-core.ts:362`) они
      красные, без mutant-а — зелёные. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/assistant-attention-core.test.ts`), снимает mutant (`git checkout`) и
      записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-attention-core.test.ts` exit 1 with mutant M5 at attention-core.ts:362 (2 new tests red), exit 0 after git checkout · mac - · 5b11a8cd2a2585968fa3b572b6240a85b2c885c7
  - evidence: review pass · PR #2927 · - - · 8b62359a1ac0420537d7440c2589d004fffe7088
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-attention-core.test.ts` exit 0, 25 of 25; diff adds tests only · mac - · 5b11a8cd2a2585968fa3b572b6240a85b2c885c7
  - evidence: review pass · PR #2927 · - - · 8b62359a1ac0420537d7440c2589d004fffe7088
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058280442/job/150908628323 · ci - · 8b62359a1ac0420537d7440c2589d004fffe7088

## Тесты

- `test/unit/assistant-attention-core.test.ts` — критерии 1 и 2 (extend: рядом с test-ом `seen` и `dismissed`, `:88`)

## Где в коде

- `src/main/assistant/core/attention-core.ts` — `ingest` (`:185`, вызов `settle` `:193`, склейка `:214`), `mark` (`:321`), `settle` (`:354`, условие `:362`).
- `src/shared/assistant/attention.ts` — `OPEN_STATES` (`:42`).
- `test/unit/assistant-attention-core.test.ts` — `waits` (`:39`), test `seen` и `dismissed` (`:88`).

## Итог

- Код верен: новые test-ы зелёные на текущем `attention-core.ts`, правки кода нет.
- Два test-а в `test/unit/assistant-attention-core.test.ts` (`:100`, `:110`), сразу за test-ом `seen` и `dismissed`:
  snoozed item после события того же subject-а в тот же день остаётся `snoozed` (событие склеено в него: `r2`,
  `events: 2`); item вчерашнего дня остаётся `new`, а событие сегодняшнего дня — отдельный item.
- Mutant M5 (убрано `(state === 'stale' && item.condition === undefined)`, `attention-core.ts:362`): оба новых test-а
  красные, exit 1; без него — 25 из 25, exit 0.
- Второй mutant: склейка (`attention-core.ts:214`) делает `new` всё, кроме `dismissed` (`glued.state !== 'dismissed'`).
  Его ловит только новый test snooze — exit 1, один красный; до Ticket-а он выживал бы.
- Существующие test-ы не тронуты.

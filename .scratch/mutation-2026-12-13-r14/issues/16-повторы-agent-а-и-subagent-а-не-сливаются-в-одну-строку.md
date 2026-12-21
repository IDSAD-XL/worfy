# 16 — быстрые вызовы одного инструмента Agent-ом и Subagent-ом не сливаются в одну строку повтора

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S27-M10

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` вид Sequence хода агента (`src/renderer/agent-turn/sequence.ts`) сворачивает подряд идущие быстрые
вызовы одного инструмента одним и тем же вызывающим в одну строку «Read ×N» (`sequence-repeat`). Серия продолжается, пока
следующий шаг — быстрый вызов того же инструмента тем же вызывающим:
`if (other.kind !== 'step' || !repeats(other.step) || other.step.by !== step.by || other.step.name !== step.name) break`
(`:320`).

Выживший mutant S27-M10: `other.step.by !== step.by ||` удалено. Быстрые вызовы одного инструмента Agent-ом и Subagent-ом
сливаются в одну строку повтора на дорожке Agent-а: вызовы Subagent-а пропадают со своей дорожки.

## Что делаем

Добавить test в `test/unit/sequence-view.test.tsx`, блок «a turn of a Session read through claudeHome.agentTurn» (`:274`),
по образцу test-а `:275`: ход с Subagent-ом строит `answer()` (`:252`; `call` и `section` внутри него, шаги Subagent-а —
в `step`), вид — `SequenceView` с подпиской `claudeHome.watchAgentTurn`.

1. Ход, где в одной секции Agent вызывает Read `r1` (1.0–1.1 s), а в ходе Subagent-а `task-1` — Read `r2` (1.2–1.3 s) и
   `r3` (1.4–1.5 s); все быстрые и без ошибки.
2. На экране нет `sequence-repeat`; строки `sequence-row-r1`, `-r2`, `-r3` есть, у `r1` `data-by` — Agent, у `r2` и
   `r3` — `sub:task-1` (как `rowOf('x1')` в `:284`).

С mutant-ом — одна строка `sequence-repeat` «Read ×3».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/sequence-view.test.tsx`: с mutant-ом «удалено `other.step.by !== step.by ||`»
      (`src/renderer/agent-turn/sequence.ts:320`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/agent-turn/sequence.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx` exit 1 with mutant S27-M10 (other.step.by !== step.by removed), exit 0 without · mac - · 408cc01caf7a7d9c8727ee68e8a6869c23d1359f
- [ ] Test проверяет строки, нарисованные на экране; ни один существующий test не изменён (и `answer()` тоже: новый
      ход строится рядом); остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx` exit 0, 31 passed; only a new test and a new fastReads() turn added · mac - · 408cc01caf7a7d9c8727ee68e8a6869c23d1359f
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/sequence-view.test.tsx` — критерии 1 и 2 (extend: блок `:274`; образец `:275`; `answer` `:252`; повтор — `:141`)

## Где в коде

- `src/renderer/agent-turn/sequence.ts` — серия повтора (`:316`–`:322`, условие `:320`).
- `test/unit/sequence-view.test.tsx` — строка повтора (`:141`), `answer` (`:252`), блок `:274`, образец `:275`, `data-by` (`:284`).

## Итог

- Новый test в `test/unit/sequence-view.test.tsx`, первым в блоке «a turn of a Session read through
  claudeHome.agentTurn» (`:295`): ход `fastReads()` (`:275`, рядом с `answer()`, который не тронут) — Agent вызывает
  Agent `ag1` и Read `r1` (1.0–1.1 s), Subagent `task-1` — Read `r2` (1.2–1.3 s) и `r3` (1.4–1.5 s). Test ждёт строку
  `ag1`, проверяет, что строки `sequence-repeat` нет, а `data-by` у `r1`, `r2`, `r3` — `agent`, `sub:task-1`,
  `sub:task-1`.
- Mutant S27-M10 (удалено `other.step.by !== step.by ||`, `sequence.ts:320`): exit 1, красный только новый test.
  Второй mutant (шаги Subagent-а получают `by` = `AGENT` вместо `subagentLane(taskId)`, `sequence.ts:198`): exit 1,
  красные новый test и test `:305`. Без mutant-ов — exit 0, 31 passed.
- Код верен и сейчас: правки в `src/renderer/agent-turn/sequence.ts` нет. Существующие test-ы не тронуты.

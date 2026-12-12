# 243 — Старый ход Codex Session берёт ожидания и числа из журнала состояний

Type: task
Status: blocked 2026-12-12T23:39Z
Blocked reason: starts after the owner accepts worfy-agent-turn 13 (owner decisions 2026-12-09 Q1, 2026-12-13 Q8)
Waits: owner
Action: Accept worfy-agent-turn 13; then this ticket starts
Blocked by: None — can start immediately
Source: решение владельца 2026-12-09 (Q1 «1-4 да»: журнал состояний — и для Session-ов Codex, Ticket worfy-polish после
приёмки worfy-agent-turn 13) и 2026-12-13 (grill 2026-12-12, Q8: Ticket написать сейчас, запускать после приёмки
worfy-agent-turn 13); spec worfy-agent-turn, «Решение», п. 6.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Журнал состояний (`src/main/agent/session-states.ts:1-25`, worfy-agent-turn 02) пишется для Session-ов Claude Code и
  Codex одинаково: `state`, `wait`, `status`, `result` с длительностью, token-ами и ценой части хода.
- Старый ход читает журнал только у Session Claude Code: `turnJournalOf` (`src/main/usage/transcript-index/turns.ts:55-80`)
  находит журнал по пути transcript-а Claude Code, а `AgentTurnPort` — «what reads an old turn of a Claude Code
  Session» (`:38`).
- Старый ход Codex собирается из истории `codex app-server` (`src/main/vendors/codex/history.ts:1-20`); у `Turn` Codex
  нет чисел, поэтому в старом ходе Codex нет ожиданий человека (штриховки), token-ов и цены, хотя журнал их хранит.

## Что строить

1. Старый ход Session Codex берёт из её журнала состояний ожидания человека (начало и конец), числа `result` (token-ы,
   цена, длительность) и compacting — так же, как ход Claude Code (`TurnJournal`).
2. Session Codex без журнала (старше журнала или запущенная не worfy) показывается как сейчас.
3. Текст в журнал не добавляется (ADR-0005, worfy-prompt-privacy): только поля, которые журнал уже пишет.
4. Английская страница функции (Sequence и Work track) говорит, что ожидания и числа есть и у Codex (только
   английская, ADR-0088).

## Где в коде

- `src/main/usage/transcript-index/turns.ts` — `turnJournalOf`, чтение старого хода
- `src/main/vendors/codex/history.ts` — старый ход Codex
- `src/main/agent/session-states.ts` — только чтение (`readSessionStates`)
- `test/unit/agent-turn-model.test.ts` и contract test старого хода Codex рядом с существующими
- `docs/features/` — страница Sequence / Work track

## Готово, когда

- [ ] Contract test: старый ход Session Codex с журналом показывает ожидание человека и числа `result`; без журнала —
      как раньше. Красный до правки.
- [ ] Страница функции говорит, что у Codex Session в старом ходе есть ожидания и числа из журнала.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Итог


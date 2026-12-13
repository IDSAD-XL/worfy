# 13 — Неразобранный «Blocked by» позади Ticket-а владельца останавливает очередь Epic-ов

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M3

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `76a5016f1` очередь Autopilot (несколько Epic-ов подряд) решает, что делать, когда в Epic-е нет готовой
Волны (`epicOutcome`, `src/shared/autopilot/epic-queue.ts:83`). Если всё, что осталось, ждёт владельца, очередь идёт к
следующему Epic-у; иначе останавливается. Ждущим владельца считается и Ticket, все незакрытые blocker-ы которого ждут
владельца (`behindOwnerOnly`, `:72`), но только если его строка «Blocked by» разобрана (`:74`).

Выживший mutant: убрано `if (!ticket.blockedParsed) return false` (`:74`). Test-ы остаются зелёными: test-ы
`epicOutcome` (`test/unit/epic-queue.test.ts:40`) не берут Ticket с неразобранной строкой позади Ticket-а владельца.
С таким кодом Ticket, чью строку «Blocked by» не разобрать (а значит, его настоящие blocker-ы неизвестны), считается
ждущим владельца. Очередь уходит к следующему Epic-у вместо остановки, и человек не узнаёт, что Ticket сломан.

## Что делаем

Добавить test в `test/unit/epic-queue.test.ts`, в блок `epicOutcome` (`:40`):
`epicOutcome('no-ready-wave', [1 blocked, Waits: owner; 2 open, blockedParsed: false, blockedNums: [1]], …)` →
`{ kind: 'stop' }`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/epic-queue.test.ts`: с mutant-ом «убрать `if (!ticket.blockedParsed) return false`»
      (`src/shared/autopilot/epic-queue.ts:74`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts`), снимает mutant
      (`git checkout`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts` exit 1 with the mutant (blockedParsed check removed at src/shared/autopilot/epic-queue.ts:74), exit 0 without it · mac - · 61b90a0357c3ce761d2decef697c70b3dd51dbd3
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts test/contract/autopilot-queue.test.ts` exit 0 (75 tests); only a new case row added to epicOutcome · mac - · 61b90a0357c3ce761d2decef697c70b3dd51dbd3
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 61b90a0357c3ce761d2decef697c70b3dd51dbd3

## Тесты

- `test/unit/epic-queue.test.ts` — критерии 1 и 2 (extend: блок `epicOutcome`, `:40`)

## Где в коде

- `src/shared/autopilot/epic-queue.ts` — `behindOwnerOnly` (`:72`), проверка разобранной строки (`:74`), `epicOutcome` (`:83`).
- `test/unit/epic-queue.test.ts` — блок `epicOutcome` (`:40`).

## Итог

- Новая строка таблицы `cases` блока `epicOutcome` — `test/unit/epic-queue.test.ts:101-107`: Ticket 1 blocked с
  `Waits: owner`, Ticket 2 open с `blockedNums: [1]` и `blockedParsed: false`, причина `no-ready-wave` →
  `{ kind: 'stop' }`. Прежние строки таблицы не тронуты; соседняя строка с неразобранной строкой (`:95`) берёт
  `blockedNums: []` и потому mutant не ловит.
- Код верен: `src/shared/autopilot/epic-queue.ts` не менялся, новый test на нём зелёный.
- Mutant 1 «убрать `if (!ticket.blockedParsed) return false`» (`epic-queue.ts:74`) — exit 1, красный только новый test.
  Mutant 2 «условие `!ticket.blockedParsed && ticket.blockedNums.length === 0`» — exit 1, красный тот же test. Оба
  сняты `git checkout`; без mutant-а — exit 0.

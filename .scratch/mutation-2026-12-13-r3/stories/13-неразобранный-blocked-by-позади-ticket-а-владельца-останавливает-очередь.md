# Code story — mutation-2026-12-13-r3 13: Неразобранный «Blocked by» позади Ticket-а владельца останавливает очередь Epic-ов

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Очередь Autopilot (несколько Epic-ов подряд) переходит к следующему Epic-у, когда всё, что осталось в текущем, ждёт
владельца. Ждущим владельца считается и Ticket, все незакрытые blocker-ы которого ждут владельца, — но только если его
строка «Blocked by» разобрана. Mutation testing показал: если убрать проверку разобранной строки, все test-ы остаются
зелёными. Тогда Ticket со сломанной строкой «Blocked by» считается ждущим владельца, очередь уходит дальше, и человек
не узнаёт, что Ticket сломан.

- Требование: [Что происходит](../issues/13-неразобранный-blocked-by-позади-ticket-а-владельца-останавливает-очередь.md#что-происходит)

## 2. Проверка, которую охраняет test

Code: `src/shared/autopilot/epic-queue.ts:71-80` · key lines: 74

```ts
/** Open, blocked or status-less, its blockers read, and every one not done waits for the owner (at least one). */
function behindOwnerOnly(ticket: QueueTicket, tickets: ReadonlyMap<number, QueueTicket>, owner: ReadonlySet<number>): boolean {
  if (ticket.state !== 'open' && ticket.state !== 'blocked' && ticket.state !== 'none') return false
  if (!ticket.blockedParsed) return false
  const pending = ticket.blockedNums.filter((num) => {
    const blocker = tickets.get(num)
    return blocker === undefined || !doneInCheckout(blocker)
  })
  return pending.length > 0 && pending.every((num) => owner.has(num))
}
```

- Что делает: Ticket с неразобранной строкой «Blocked by» никогда не считается ждущим владельца, какие бы номера из
  строки ни достались. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет `behindOwnerOnly` и строку `:74` местом выжившего mutant-а.
- Без него: номера, вынутые из неразобранной строки, — не настоящие blocker-ы; если они указывают только на Ticket
  владельца, очередь Epic-ов идёт дальше вместо остановки.
- Требование: [Что происходит](../issues/13-неразобранный-blocked-by-позади-ticket-а-владельца-останавливает-очередь.md#что-происходит)
- Риски и пробелы test-ов: test проверяет open Ticket; blocked и status-less Ticket с неразобранной строкой отдельной
  строкой таблицы не проверены, но идут через ту же проверку.

## 3. Test: неразобранная строка, которая называет только Ticket владельца

Code: `test/unit/epic-queue.test.ts:95-107` · key lines: 98, 105

```ts
    {
      name: 'an open Ticket behind an unparsed Blocked by line stops the Run',
      reason: 'no-ready-wave',
      tickets: [t(1, 'blocked', [], owner), t(2, 'open', [], { blockedParsed: false })],
      expected: STOP,
    },
    // The numbers read from an unparsed line are not its real blockers, so pointing only at the owner Ticket proves nothing.
    {
      name: 'an open Ticket with an unparsed Blocked by line that names only the owner Ticket stops the Run',
      reason: 'no-ready-wave',
      tickets: [t(1, 'blocked', [], owner), t(2, 'open', [1], { blockedParsed: false })],
      expected: STOP,
    },
```

- Что делает: новая строка таблицы `cases` (после прежней): Ticket 1 ждёт владельца, Ticket 2 open, его неразобранная
  строка дала `blockedNums: [1]`; `epicOutcome` обязан вернуть `{ kind: 'stop' }`.
- Почему здесь: Ticket просит test в блоке `epicOutcome` этого файла. Прежняя строка с `blockedNums: []` mutant не ловит:
  без blocker-ов `pending` пуст, и `behindOwnerOnly` возвращает `false` и без проверки разобранной строки.
- Без него: проверку `:74` можно убрать или сузить, и ни один test этого не заметит.
- Требование: [Готово, когда, п. 1](../issues/13-неразобранный-blocked-by-позади-ticket-а-владельца-останавливает-очередь.md#готово-когда)
- Риски и пробелы test-ов: not recorded.

## 4. Как проверено

- Mutant «убрать `if (!ticket.blockedParsed) return false`»: `node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts`
  — exit 1, красный только новый test.
- Mutant «условие `!ticket.blockedParsed && ticket.blockedNums.length === 0`»: та же команда — exit 1, красный новый test.
- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts test/contract/autopilot-queue.test.ts`
  — exit 0, 75 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему прежняя строка таблицы с неразобранной строкой «Blocked by» не ловила mutant?
   Ответ: у неё `blockedNums: []`, значит `pending` пуст, и `pending.length > 0` даёт `false` и без проверки `:74`.
   Строки: `src/shared/autopilot/epic-queue.ts:79`, `test/unit/epic-queue.test.ts:98`
2. Чем плох переход к следующему Epic-у в этом случае, если blocker и правда Ticket владельца?
   Ответ: из неразобранной строки настоящие blocker-ы неизвестны; очередь должна остановиться, чтобы человек увидел
   сломанный Ticket.
   Строки: `test/unit/epic-queue.test.ts:101`

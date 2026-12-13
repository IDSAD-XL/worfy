# Code story — mutation-2026-12-13-r3 10: Turn, который после Stop всё же закончился нормально, не помечается прерванным

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Session отдаёт окну событие `result` в конце каждого turn-а, и поле `interrupted` говорит, что turn оборван. После Stop
(`agent.interrupt`) прерванным считается только turn, который кончился ошибкой. Единственный test Stop проверял turn,
который Stop действительно оборвал (`isError: true`). Mutation testing показал: условие можно сократить до
`this.interrupted`, и все test-ы останутся зелёными, а полный ответ, который успел закончиться после Stop, окно покажет
оборванным.

- Требование: [Что происходит](../issues/10-turn-законченный-нормально-после-stop-не-прерванный.md#что-происходит)

## 2. Правило, которое охраняет test

Code: `src/main/agent/session.ts:1366-1370` · key lines: 1369

```ts
      case 'result':
        // A failed turn after agent.interrupt counts as interrupted even when the Vendor gives no
        // abort reason; a turn that finished normally despite the request does not.
        this.emit({ ...event, interrupted: event.interrupted || (this.interrupted && event.isError) })
        this.interrupted = false
```

- Что делает: помечает `result` прерванным, если Vendor сам так сказал, или если был Stop и turn кончился ошибкой.
  Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку `:1369` как место выжившего mutant-а.
- Без него: при условии `this.interrupted` любой turn после Stop помечен прерванным, даже законченный нормально.
- Требование: [Что происходит](../issues/10-turn-законченный-нормально-после-stop-не-прерванный.md#что-происходит)
- Риски и пробелы test-ов: not recorded.

## 3. Сценарий fake agent-а: Stop пришёл, а turn закончился нормально

Code: `test/fixtures/agent-scripts/interrupt-finished.jsonl:5-5` · key lines: 5

```jsonl
{"fake": "wait_interrupt"}
```

- Что делает: первые строки повторяют `interrupt.jsonl` (init, начало ответа, ожидание `interrupt()` в строке 5);
  после Stop fake agent отдаёт полный ответ (`stop_reason: "end_turn"`) и в строке 7 `result` с `is_error: false` и
  `terminal_reason: "completed"`, без строки `[Request interrupted by user]`. Строки 6–7 здесь не процитированы: в них
  поле `uuid` в форме, которую `story-check` принимает за личные данные.
- Почему здесь: Ticket просит свой сценарий в `test/fixtures/agent-scripts/` по образцу `interrupt.jsonl`; менять
  существующие сценарии Ticket запрещает.
- Без него: fake agent не умеет закончить turn нормально после `interrupt()`, и случай нечем проверить.
- Требование: [Что делаем](../issues/10-turn-законченный-нормально-после-stop-не-прерванный.md#что-делаем)
- Риски и пробелы test-ов: `terminal_reason: "completed"` даёт Vendor-у самому не назвать turn прерванным; сценарий,
  где Vendor называет прерванным успешный turn, не проверяется.

## 4. Test рядом с test-ом Stop

Code: `test/contract/agent-session.test.ts:273-284` · key lines: 281, 283

```ts
  // Stop came too late: the Vendor finished the turn normally, so its full answer is not shown as cut off.
  it('a turn that ends normally after interrupt is not marked interrupted', async () => {
    const h = await harness('interrupt-finished')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'count to ten' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta')).toHaveLength(1))
    expect(h.states([id]).at(-1)).toBe('busy')

    expect(await h.ok('agent.interrupt', { sessionId: id })).toEqual({ interrupted: true })
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    expect(ofType(h.eventsOf([id]), 'result')).toMatchObject([{ isError: false, interrupted: false }])
  })
```

- Что делает: ведёт turn до первого куска ответа, жмёт Stop (Session отвечает `interrupted: true`, то есть запрос
  принят), ждёт `idle` и требует ровно один `result` с `isError: false` и `interrupted: false`.
- Почему здесь: Ticket просит test в этом файле рядом с test-ом Stop.
- Без него: mutant «`(this.interrupted && event.isError)` → `this.interrupted`» выживает.
- Требование: [Готово, когда, п. 1](../issues/10-turn-законченный-нормально-после-stop-не-прерванный.md#готово-когда)
- Риски и пробелы test-ов: test не проверяет, что флаг Stop сброшен для следующего turn-а (`:1370`).

## 5. Как проверено

- Mutant «`(this.interrupted && event.isError)` → `this.interrupted`»: `node scripts/vitest-electron.mjs test/contract/agent-session.test.ts`
  — exit 1, красный только новый test.
- Mutant «`(this.interrupted && event.isError)` → `(this.interrupted || event.isError)`»: та же команда — exit 1,
  красный новый test.
- Без mutant-а: та же команда — exit 0, 37 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему в test-е нужна проверка `agent.interrupt` → `{ interrupted: true }`, если ждём `interrupted: false` в `result`?
   Ответ: она показывает, что Stop действительно принят и флаг Session поднят; без неё test был бы зелёным и у кода,
   который Stop просто не заметил, и mutant с `this.interrupted` не дал бы красного.
   Строки: `test/contract/agent-session.test.ts:281`
2. Почему сценарий кончается `terminal_reason: "completed"`, а не без `terminal_reason`?
   Ответ: так Vendor сам не называет turn прерванным (`event.interrupted` — false), и пометка зависит только от
   правила Session в `:1369`.
   Строки: `test/fixtures/agent-scripts/interrupt-finished.jsonl:7`, `src/main/agent/session.ts:1369`

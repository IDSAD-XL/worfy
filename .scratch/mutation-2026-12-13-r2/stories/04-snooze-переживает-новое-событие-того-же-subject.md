# Code story — mutation-2026-12-13-r2 04: Snooze item-а Assistant переживает новое событие того же subject

Kind: pr · Epic: mutation-2026-12-13-r2 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а M5 в `settle` ядра внимания Assistant
(`src/main/assistant/core/attention-core.ts:362`): без условия `(state === 'stale' && item.condition === undefined)`
новое событие делает `stale` любой открытый item своего subject-а. Snoozed item тогда становится `stale`, склейка
поднимает его в `new`, и отложенный человеком вопрос возвращается. Test-ы оставались зелёными: test `seen` и
`dismissed` берёт два состояния, на которых mutant ничего не меняет. Ticket — только test-ы; код верен, правки кода нет.

- Требование: [Что происходит](../issues/04-snooze-переживает-новое-событие-того-же-subject.md#что-происходит)

## 2. Snooze переживает событие того же дня

Code: `test/unit/assistant-attention-core.test.ts:100-108` · key lines: 104, 106, 107

```ts
  it('a snoozed item stays snoozed when its subject has news the same day', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    const snoozed = core.ingest(waits(1, 'r1'))!
    core.mark(PROJECT, snoozed.id, 'snoozed')
    time.add(HOUR)
    core.ingest(waits(1, 'r2'))
    expect(core.items(PROJECT).map((item) => [item.id, item.revision, item.events, item.state])).toEqual([[snoozed.id, 'r2', 2, 'snoozed']])
  })
```

- Что делает: откладывает item, через час того же дня отдаёт ядру новое событие того же subject-а и ждёт один item:
  событие склеено в него (`r2`, `events: 2`), а state остаётся `snoozed`.
- Почему здесь: Ticket называет этот файл и место рядом с test-ом `seen` и `dismissed`; почему snooze должен
  переживать новость — не записано, кроме комментария в склейке («A dismissed or snoozed item stays so»).
- Без него: mutant M5 и mutant склейки «`new` всё, кроме `dismissed`» (`attention-core.ts:214`) выживают.
- Требование: [Что делаем, п. 1](../issues/04-snooze-переживает-новое-событие-того-же-subject.md#что-делаем)
- Риски и пробелы test-ов: событие следующего дня для snoozed item-а не проверено — оно даёт новый item, а судьбу
  старого проверяет только шаг 3 и только для `new`.

## 3. Вчерашний item остаётся открытым

Code: `test/unit/assistant-attention-core.test.ts:110-121` · key lines: 114, 116, 118

```ts
  it('an open item of yesterday stays open when its subject has news today; the news is an item of its own', () => {
    const time = clock('2026-11-12T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    const yesterday = core.ingest(waits(1, 'r1'))!
    time.set('2026-11-13T09:00:00Z')
    const today = core.ingest(waits(1, 'r2'))!
    expect(today.id).not.toBe(yesterday.id)
    expect(core.items(PROJECT).map((item) => [item.id, item.revision, item.state])).toEqual([
      [yesterday.id, 'r1', 'new'],
      [today.id, 'r2', 'new'],
    ])
  })
```

- Что делает: item вчерашнего дня, событие сегодняшнего: ждёт два item-а, оба `new`.
- Почему здесь: Ticket, п. 2; склейка идёт только в пределах одного дня, поэтому вчерашний item склейкой не
  поднимется, и `stale` от M5 здесь видно сразу.
- Без него: с M5 вчерашний item молча уходит в `stale` и пропадает из открытых, а test-ы зелёные.
- Требование: [Что делаем, п. 2](../issues/04-snooze-переживает-новое-событие-того-же-subject.md#что-делаем)
- Риски и пробелы test-ов: состояние `seen` вчерашнего item-а не проверено.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/unit/assistant-attention-core.test.ts`: с mutant-ом M5 — exit 1, красные оба
новых test-а; с mutant-ом склейки — exit 1, красный test snooze; без mutant-ов — exit 0, 25 из 25. `pnpm typecheck`,
`pnpm lint` — exit 0.

## Проверить себя

1. Почему test `seen` и `dismissed` не ловил M5, а test snooze ловит?
   Ответ: `seen` склейка и так делает `new`, а `dismissed` не открыт и `settle` его не трогает; `snoozed` открыт, M5
   делает его `stale`, а склейка поднимает `stale` в `new` — вместо ожидаемого `snoozed`.
   Строки: `test/unit/assistant-attention-core.test.ts:100-108`
2. Зачем во втором test-е событие на следующий день, а не через час?
   Ответ: событие того же дня склеилось бы в item и сделало бы его `new` при любом `settle`; только на новом дне
   вчерашний item остаётся отдельным, и его `stale` видно.
   Строки: `test/unit/assistant-attention-core.test.ts:110-121`

## 5. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13-r2 04 (a snooze survives a new event of the same subject). Test-only: no file under src/ changed, no existing test changed (only new tests). No sleep or timing bound added. The «Итог» line numbers and exit codes match.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): M5 (`attention-core.ts:362`) → exit 1, both new tests red; clean → exit 0 (25/25).
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: low — ticket mutation-2026-12-13-r2 04 (one reviewer for five test-only PRs)
> Review tokens: 90587 for the five PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head d1967376b, now 8b62359a1.

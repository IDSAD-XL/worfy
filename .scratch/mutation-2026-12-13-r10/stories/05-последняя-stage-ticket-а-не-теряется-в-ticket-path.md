# Code story — mutation-2026-12-13-r10 05: Последняя Stage Ticket-а не теряется в Ticket path

Kind: pr · Epic: mutation-2026-12-13-r10 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а S13-M3 в `stagesOf` (`src/shared/flight-recorder/spans.ts:454`):
без условия `|| index === raws.length - 1` фильтр span-ов отбрасывает и последнюю Stage, если Ticket вошёл в неё в
самом конце своего отрезка. Тогда Ticket path кончается прежней Stage, и человек видит Ticket ещё в Implementing,
хотя PR уже открыт. Test-ы оставались зелёными: ни в одном последняя Stage не длилась нулевое время. Ticket — только
test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/05-последняя-stage-ticket-а-не-теряется-в-ticket-path.md#что-происходит)

## 2. Последняя Stage нулевой длины остаётся в пути

Code: `test/unit/ticket-path.test.ts:310-319` · key lines: 313, 316, 318

```ts
  it('keeps the Stage the Ticket entered at the very end of its span, though it lasted no time', () => {
    // The PR opened at `now`, with no CI seen: the Ticket moved on to Agent review and stands there for zero
    // time. That last Stage is still its own: the path does not end on the Stage before it.
    const path = ticketPath({ ticket: 'e/01', events: [claimed('10:00'), prOpened('10:30')], pipeline: DEFAULT_PIPELINE, now: T('10:30') })
    expect(path.attempts.map((item) => [item.label, item.attempt, item.start, item.end])).toEqual([
      ['Implementing + CI', 1, at('10:00'), at('10:30')],
      ['Agent review', 1, at('10:30'), null],
    ])
    expect([path.stages.at(-1)?.id, path.attempts.at(-1)?.stages]).toEqual(['agent-review', ['agent-review']])
  })
```

- Что делает: Ticket взят в 10:00, PR открыт в 10:30, и `now` — тоже 10:30. Test ждёт две попытки: `Implementing + CI`
  до 10:30 и открытую `Agent review` с 10:30; последняя Stage в `stages` и в `attempts` — `agent-review`.
- Почему здесь: Ticket называет этот файл и блок «a Ticket of a manual Wave (no Run)»; ожидаемая Stage — литерал из
  прогона кода без mutant-а, как просит пункт 1 Ticket-а. Почему PR без CI-событий ведёт сразу в Agent review — не
  записано в Ticket-е; так считает текущий `stagesOf`.
- Без него: mutant S13-M3 выживает — путь кончается на `Implementing + CI` с закрытым концом, и Ticket path называет
  её последней.
- Требование: [Что делаем, п. 1](../issues/05-последняя-stage-ticket-а-не-теряется-в-ticket-path.md#что-делаем)
- Риски и пробелы test-ов: путь Run-а (`stageRowOfTicket(…).current`, пункт 2 Ticket-а) этим test-ом не проверен —
  пункт 1 краснеет сам, и запасной путь не понадобился.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/unit/ticket-path.test.ts`: с mutant-ом S13-M3 — exit 1, красный только новый
test; с mutant-ом `index === raws.length - 2` — exit 1, красные новый test и test `:124`; с mutant-ом `index === 0` —
exit 1, 16 красных; без mutant-ов — exit 0, 32 из 32. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему Stage `Agent review` здесь вообще могла пропасть, хотя Ticket на ней стоит?
   Ответ: PR открыт ровно в `now`, поэтому у последнего span-а `until` равен `start`; фильтр нулевых span-ов
   оставляет его только по исключению «последний в списке».
   Строки: `test/unit/ticket-path.test.ts:310-319`
2. Почему первая попытка называется `Implementing + CI`, а не две отдельные?
   Ответ: `pr-opened` без CI-событий переводит Ticket из Implementing сразу в Agent review; span, закрытый этим
   прыжком вперёд, покрывает все пропущенные Stage, в том числе CI. Отдельной Stage CI в этом пути нет.
   Строки: `test/unit/ticket-path.test.ts:313-316`

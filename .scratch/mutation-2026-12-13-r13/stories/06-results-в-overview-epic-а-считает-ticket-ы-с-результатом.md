# Code story — mutation-2026-12-13-r13 06: «Results» в Overview Epic-а считает Ticket-ы с результатом, а не все

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Сводка «Work» на вкладке Overview экрана Epic-а показывает число результатов — Ticket-ов с разделом Result. Прогон
mutation testing заменил счёт на число всех Ticket-ов, и все test-ы остались зелёными: test Overview проверяет другие
сводки, а сводку «Work» — нет. С таким кодом человек видит больше результатов, чем есть.

- Требование: [Что происходит](../issues/06-results-в-overview-epic-а-считает-ticket-ы-с-результатом.md#что-происходит)

## 2. Код, который test держит

Code: `src/renderer/epic-overview/EpicOverview.tsx:279-292` · key lines: 281, 291

```tsx
function WorkSummary({ overview, onTab }: { overview: Overview; onTab: (tab: TabId) => void }) {
  const prs = overview.tickets.reduce((sum, ticket) => sum + ticket.prs.length, 0)
  const results = overview.tickets.filter((ticket) => ticket.result !== null).length
  return (
    <section className="w-eo__section" aria-labelledby="w-eo-sum-work" data-testid="epic-overview-work-summary">
      <h2 id="w-eo-sum-work" className="w-eo__h">
        Work
      </h2>
      <dl className="w-eo__kv">
        <dt>Pull requests</dt>
        <dd>{prs === 0 ? 'none yet' : prs}</dd>
        <dt>Results</dt>
        <dd>{results === 0 ? 'none yet' : results}</dd>
      </dl>
```

- Что делает: считает только Ticket-ы, у которых есть результат, и пишет «none yet», когда их нет.
- Почему здесь: Ticket называет `WorkSummary` (`:279`, счёт на `:281`); код не менялся.
- Без него: «Results» показывает число всех Ticket-ов Epic-а.
- Требование: [Что происходит](../issues/06-results-в-overview-epic-а-считает-ticket-ы-с-результатом.md#что-происходит)
- Риски и пробелы test-ов: строку «Pull requests» новый test не проверяет — её Ticket не просил.

## 3. Test: значение после «Results» на экране

Code: `test/unit/epic-overview-view.test.tsx:255-267` · key lines: 258, 259, 263, 266

```tsx
  it('Overview: «Results» in the Work summary counts the Tickets with a result, not all Tickets', () => {
    /** The value right after the term «Results» in the Work summary. */
    const resultsValue = () => {
      const term = within(screen.getByTestId('epic-overview-work-summary')).getByText('Results')
      return term.nextElementSibling?.textContent
    }
    // Three Tickets, a Result section only in the first one.
    view()
    expect(resultsValue()).toBe('1')
    cleanup()
    view(readOf({ tickets: [] }))
    expect(resultsValue()).toBe('none yet')
  })
```

- Что делает: находит в сводке «Work» текст «Results» и читает следующий за ним `dd`; с фикстурой по умолчанию (три
  Ticket-а, Result только у первого) ждёт `1`, у Epic-а без Ticket-ов — «none yet».
- Почему здесь: Ticket просит test в блоке «the tabs» рядом с test-ом Overview и проверку через текст на экране.
- Без него: mutant S22-M8 выживает, как в прогоне.
- Требование: [Готово, когда, п. 1](../issues/06-results-в-overview-epic-а-считает-ticket-ы-с-результатом.md#готово-когда)
- Риски и пробелы test-ов: случай «несколько Ticket-ов с результатом» не проверен: в фикстуре файл с Result один.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/epic-overview-view.test.tsx` без mutant-ов — exit 0, 27 test-ов.
- Mutant S22-M8 «`tickets.filter(...).length` → `tickets.length`» (`:281`) — exit 1, получено `3`.
- Mutant «`results === 0 ? 'none yet' : results` → `results`» (`:291`) — exit 1, получено `0`.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему фикстура по умолчанию отличает верный счёт от mutant-а S22-M8?
   Ответ: в ней три Ticket-а, а раздел Result только у первого: верный счёт даёт `1`, число всех Ticket-ов — `3`.
   Строки: `test/unit/epic-overview-view.test.tsx:262-263`
2. Зачем вторая половина test-а с пустым списком Ticket-ов?
   Ответ: она держит ветку «none yet» при нуле результатов; без неё замена на голое число прошла бы.
   Строки: `test/unit/epic-overview-view.test.tsx:265-266`

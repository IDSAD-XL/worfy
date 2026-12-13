# Code story — mutation-2026-12-13-r12 11: Run history: поздний «Retry» не заменяет другой Run, в Overview блоки только своего Ticket-а

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Код был верен, но два его условия ничем не держались. Панель деталей Run history
(`src/renderer/flight-recorder/DetailPanel.tsx`) кладёт ответ «Retry» на экран, только если экран всё ещё
показывает тот же Run, и в Overview Ticket-а показывает строки «Block» только этого Ticket-а. Mutant S23-M8
(проверка Run-а → `true`) и mutant S23-M9 (фильтр блоков → `true`) пережили все test-ы: test-ы «Retry» оставались
на одном Run-е, а ни в одном Run-е fixture не было блоков двух Ticket-ов.

- Требование: [Что происходит](../issues/11-run-history-поздний-retry-и-блоки-только-своего-ticket-а.md#что-происходит)

## 2. Test: в Overview Ticket-а только его строки «Block»

Code: `test/unit/flight-recorder-detail.test.tsx:287-297` · key lines: 290, 292, 294, 296

```tsx
  it('Overview of a Ticket: «Block» rows of that Ticket only, not of another Ticket of the Run', async () => {
    const at = Date.parse('2026-10-18T00:00:00.000Z')
    const block = (ticket: string, reason: string) => ({ ticket, at, until: at + 60_000, reason, waits: null, cleared: false, source: 'journal' as const })
    const blocks = [block('worfy-pipeline/03', 'reason A of ticket 03'), block('worfy-pipeline/05', 'reason B of ticket 05')]
    await show(runViewSchema.parse({ ...NIGHT, timeline: { ...NIGHT.timeline, blocks } }))
    await select('ticket:worfy-pipeline/03')
    const rows = within(panel()).getAllByTestId('run-history-detail-block').map((row) => row.querySelector('td')?.textContent ?? '')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain('reason A of ticket 03')
    expect(rows.join('\n')).not.toContain('reason B of ticket 05')
  })
```

- Что делает: даёт ночному Run-у блоки Ticket-ов 03 и 05 с разными причинами, выбирает span Ticket-а 03 и читает
  строки «Block» панели: строка одна, с причиной 03, причины 05 нет.
- Почему здесь: Ticket называет этот файл и блок «the detail panel». Вид проходит через `runViewSchema.parse`, чтобы
  блоки были в форме, которую принимает граница IPC.
- Без него: mutant S23-M9 выживает — Overview Ticket-а показывает причины блокировки всех Ticket-ов Run-а.
- Требование: [Готово, когда, п. 2](../issues/11-run-history-поздний-retry-и-блоки-только-своего-ticket-а.md#готово-когда)
- Риски и пробелы test-ов: текст строки целиком (время, «Waits», «cleared at») test не проверяет — только причину.

## 3. Test: поздний «Retry» не заменяет выбранный другой Run

Code: `test/unit/flight-recorder-detail.test.tsx:379-400` · key lines: 382, 384, 387, 393, 396, 398

```tsx
  it('a «Retry» that answers after another Run was chosen leaves that Run on screen', async () => {
    const held = deferred()
    const other = twoWaves()
    await show(withoutGithub(), NIGHT, { more: [{ item: TWO_WAVES_ITEM, view: other }], retry: () => held.promise })
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('run-history-github')).getByRole('button', { name: 'Retry' }))
    })
    await act(async () => {
      fireEvent.change(screen.getByTestId('run-history-choose'), { target: { value: TWO_WAVES } })
    })
    const otherTicket = other.timeline.spans.find((span) => span.kind === 'ticket')!.id
    expect(rowOf(otherTicket)).not.toBeNull()
    // The night Run's answer comes now: the screen keeps showing the Run the person chose.
    await act(async () => {
      held.answer({ ok: true, value: NIGHT })
      await held.promise
    })
    expect((screen.getByTestId('run-history-choose') as HTMLSelectElement).value).toBe(TWO_WAVES)
    expect(rowOf(otherTicket)).not.toBeNull()
    expect(rowOf('ticket:worfy-pipeline/07')).toBeNull()
    expect(rowOf(IMPL_07_RETRY)).toBeNull()
  })
```

- Что делает: человек жмёт «Retry» в notice ночного Run-а, ответ main задержан; затем выбирает в поле «Run» Run
  TWO_WAVES; только потом приходит ответ «Retry» с timeline ночного Run-а. На экране остаётся TWO_WAVES: строка его
  Ticket-а есть, строк ночного Run-а нет.
- Почему здесь: Ticket называет этот файл, блок ««GitHub did not answer» and «Retry»» и образцы — `deferred` и
  test смены Run-а.
- Без него: mutant S23-M8 выживает — медленный «Retry» Run-а A показывает его timeline под именем Run-а B.
- Требование: [Готово, когда, п. 1](../issues/11-run-history-поздний-retry-и-блоки-только-своего-ticket-а.md#готово-когда)
- Риски и пробелы test-ов: случай другого Project-а с тем же Run-ом (часть условия `projectId`) test не
  проверяет: mutant «только `shown.run === run`» он не поймает.

## 4. Что сознательно не меняли

`src/renderer/flight-recorder/DetailPanel.tsx` не тронут: без mutant-ов оба test-а зелёные. Существующие test-ы не
менялись.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/flight-recorder-detail.test.tsx` — exit 1 с mutant-ом S23-M8, exit 1 с
  mutant-ом S23-M9, exit 1 с mutant-ом «проверка только `projectId`»; каждый снят `git checkout`, без них exit 0
  (36 test-ов).
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0.

## Проверить себя

1. Почему test выбирает другой Run до того, как придёт ответ «Retry», а не после?
   Ответ: условие в `retryGithub` смотрит на Run на экране в момент ответа; если ответ придёт раньше выбора, экран
   ещё показывает тот же Run, и mutant ничего не меняет.
   Строки: `test/unit/flight-recorder-detail.test.tsx:386-394`
2. Зачем в Run-е блоки двух разных Ticket-ов, а не одного?
   Ответ: с одним блоком фильтр по Ticket-у и фильтр «всё» дают одни и те же строки; только чужой блок отличает
   верный код от mutant-а S23-M9.
   Строки: `test/unit/flight-recorder-detail.test.tsx:290-296`

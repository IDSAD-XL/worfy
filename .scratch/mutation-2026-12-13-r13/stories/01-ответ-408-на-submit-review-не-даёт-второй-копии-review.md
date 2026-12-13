# Code story — mutation-2026-12-13-r13 01: Ответ 408 на Submit review оставляет отметку «не подтверждено»: второй Submit не публикует копию

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Submit review публикует черновик review одним POST на GitHub. Если POST упал, код решает, отказал ли GitHub: ответ
4xx — отказ, review не создан, отметка `submittingAt` снимается. Ответ 408 (timeout) — исключение: review мог дойти,
поэтому отметка остаётся, и следующий Submit сначала ищет review на GitHub. Mutation testing нашёл выживший mutant
S21-M1: исключение для 408 удалено, и все test-ы оставались зелёными — они проверяли ответы 500, 502 и 422, но не 408.
С таким mutant-ом второй Submit после 408 публикует review ещё раз, и на PR две копии одного review.

- Требование: [Что происходит](../issues/01-ответ-408-на-submit-review-не-даёт-второй-копии-review.md#что-происходит)

## 2. Правило, которое охраняет новый test

Code: `src/main/github/pr-review-submit.ts:433-438` · key lines: 435

```ts
function refusedByGithub(error: unknown): string | null {
  const status = /\(HTTP (\d{3})\)/u.exec(messageOf(error))?.[1]
  if (status === undefined || !status.startsWith('4') || status === '408') return null
  const said = error instanceof GhExitError ? githubMessage(error.output) : null
  return said ?? firstLine(messageOf(error))
}
```

- Что делает: по статусу из сообщения `gh` решает, отказал ли GitHub; `null` значит «не отказ, review мог дойти», и
  тогда черновик возвращается в `draft` с причиной `UNCONFIRMED`, но с отметкой `submittingAt`. Строка 435 исключает
  408 из отказов. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет эту строку местом выжившего mutant-а S21-M1; почему исключение только для 408, а не,
  например, для 429 — not recorded.
- Без него: ответ 408 снимает отметку, и следующий Submit, не глядя на GitHub, публикует review второй раз.
- Требование: [Что происходит](../issues/01-ответ-408-на-submit-review-не-даёт-второй-копии-review.md#что-происходит)
- Риски и пробелы test-ов: случай «408, а review на самом деле дошёл» отдельным test-ом не проверен; его держит test
  GitHub 502 с `landed: true`, который идёт тем же путём `UNCONFIRMED`.

## 3. Новый test

Code: `test/contract/pr-review-submit.test.ts:317-333` · key lines: 319, 323, 327, 330, 331

```ts
  it('GitHub 408 (a timeout, not a refusal): the draft keeps its mark, and a Submit right after is refused instead of posting a second copy', { timeout: ms(60_000) }, async () => {
    const comments = [on(2, 'One.')]
    const s = await setup(draftOf([{ comment: comments[0]!, by: 'person' }]), { reviews: { status: 408 } })
    const input = shown({ event: 'COMMENT', body: 'Body.', comments })
    const failed = await s.submitter.submit(s.root, API, PR, input)
    expect(failed.outcome).toBe('failed')
    expect(failed.reason).toContain(UNCONFIRMED)
    const kept = s.onDisk()
    expect(kept.state).toBe('draft')
    // A timed-out POST may have landed: the mark stays, so the next Submit looks on GitHub first.
    expect(kept.submittingAt).toBeDefined()
    const soon = await s.submitter.submit(s.root, API, PR, input)
    expect(soon.outcome).toBe('refused')
    expect(soon.reason).toContain(NOT_LISTED_YET)
    expect(s.writes().filter(isPost)).toHaveLength(1)
    expect(s.writes()).toHaveLength(1)
  })
```

- Что делает: stand-in `gh` отвечает на POST статусом 408. Первый Submit должен вернуть `failed` с `UNCONFIRMED` и
  оставить на диске черновик `draft` с `submittingAt`; второй Submit сразу — `refused` с `NOT_LISTED_YET`, и за оба
  Submit-а уходит один POST.
- Почему здесь: Ticket просит test в блоке «Submit review» этого файла, рядом с test-ом GitHub 500, по его образцу.
- Без него: mutant S21-M1 и любой другой сдвиг исключения с 408 проходят незамеченными.
- Требование: [Готово, когда](../issues/01-ответ-408-на-submit-review-не-даёт-второй-копии-review.md#готово-когда)
- Риски и пробелы test-ов: test не идёт дальше, к Submit-у после `LISTING_WAIT_MS`; этот путь держит test GitHub 500.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/contract/pr-review-submit.test.ts` — exit 0, 25 passed.
- Mutant S21-M1 (`|| status === '408'` удалено): та же команда — exit 1, красный только новый test.
- Mutant `'408'` → `'409'` на той же строке: та же команда — exit 1, красный только новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему ответ 408 нельзя считать отказом GitHub, как остальные 4xx?
   Ответ: 408 — timeout: запрос мог дойти, и review мог быть создан; снять отметку значит разрешить второму Submit-у
   публиковать копию, не глядя на GitHub.
   Строки: `src/main/github/pr-review-submit.ts:435`, `test/contract/pr-review-submit.test.ts:327`
2. Что в test-е ловит mutant, даже если бы причина первого Submit-а не проверялась?
   Ответ: второй Submit: с mutant-ом отметки нет, он не отказывает с `NOT_LISTED_YET`, а шлёт второй POST, и
   `s.writes()` насчитывает два.
   Строки: `test/contract/pr-review-submit.test.ts:328-332`

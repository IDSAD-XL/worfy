# Code story — mutation-2026-12-13-r11 09: комментарий review на пустой строке после нового head помечен `moved`, а не переезжает

Kind: pr · Epic: mutation-2026-12-13-r11 · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Черновик review PR хранит у каждого комментария anchor — текст строк, на которых он стоит. После нового head функция
`reanchor` ищет этот текст в новой версии файла и переносит комментарий на ближайшее место; не нашла — оставляет на
прежней строке с отметкой `moved`. Пустой anchor места не ищет. Mutation testing нашёл выживший mutant S18-M4: без
проверки пустого anchor-а комментарий молча переезжает на ближайшую пустую строку без `moved`. Test-ы блока «finding
the lines again after a new head» брали только непустые anchor-ы, поэтому оставались зелёными.

- Требование: [Что происходит](../issues/09-комментарий-на-пустой-строке-помечен-moved.md#что-происходит)

## 2. Правило, которое держит новый test

Code: `src/main/github/pr-review-draft.ts:194-200` · key lines: 196, 198

```ts
    const length = file === null ? 0 : file.at(-1) === '' ? file.length - 1 : file.length
    // A place where the whole range would not fit — past the end of the file — is no place.
    const places = file === null || anchor.text.trim() === '' ? [] : placesOf(file, lines).filter((place) => place + size - 1 <= length)
    if (places.length === 0) {
      next.anchors[index] = { ...anchor, moved: true }
      return
    }
```

- Что делает: строка 196 не ищет мест ни для файла, которого нет на новом head, ни для anchor-а из пустого текста;
  без мест строка 198 оставляет комментарий на прежней строке и ставит `moved: true`. Код не менялся: новый test на нём
  зелёный.
- Почему здесь: Ticket называет строку 196 местом выжившего mutant-а S18-M4. Почему пустой anchor не ищет мест, Ticket
  объясняет: пустых строк в файле много, и любая из них была бы случайным выбором.
- Без него: комментарий на пустой строке уходит на GitHub на строку, которую человек не выбирал, и отметки, что его
  надо проверить, нет.
- Требование: [Что происходит](../issues/09-комментарий-на-пустой-строке-помечен-moved.md#что-происходит)
- Риски и пробелы test-ов: anchor из одних пробелов новый test не берёт; mutant `.trim() === ''` → `=== ''` он не ловит.

## 3. Новый test

Code: `test/unit/pr-review-draft-format.test.ts:234-242` · key lines: 238, 240, 241

```ts
  it('a comment on an empty line is not moved to another empty line: it stays in place, marked moved', () => {
    // A file has many empty lines; any of them would be a guess, not the line the person chose.
    const draft = newReviewDraft(REPO, PR, HEAD)
    draft.payload.comments.push({ path: 'a.ts', side: 'RIGHT', line: 3, body: 'x' })
    draft.anchors.push({ text: '', by: 'person' })
    const after = reanchor(draft, NEXT, (path) => (path === 'a.ts' ? 'x\na\nb\nc\n\nd' : null))
    expect(after.anchors[0]!.moved).toBe(true)
    expect(after.payload.comments[0]!.line).toBe(3)
  })
```

- Что делает: черновик с одним комментарием человека на строке 3 `a.ts` и пустым anchor-ом; в новой версии файла
  пустая строка 5. После `reanchor` комментарий остаётся на строке 3 и помечен `moved`.
- Почему здесь: Ticket просит test в блоке «finding the lines again after a new head», по образцу test-а о диапазоне за
  концом файла, с этими данными.
- Без него: mutant S18-M4 проходит незамеченным.
- Требование: [Готово, когда, п. 1](../issues/09-комментарий-на-пустой-строке-помечен-moved.md#готово-когда)
- Риски и пробелы test-ов: проверен один комментарий на одной строке; диапазон с пустым anchor-ом отдельного test-а не
  имеет — Ticket его не просит.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/pr-review-draft-format.test.ts` — exit 0, 21 passed; с
  четырьмя contract test-ами модуля — exit 0, 99 passed.
- Mutant S18-M4 (`file === null || anchor.text.trim() === ''` → `file === null`): та же команда — exit 1, красный
  только новый test.
- Mutant `anchor.text.trim() === ''` → `anchor.text.trim() === 'x'`: та же команда — exit 1, красный только новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему комментарий с пустым anchor-ом не переносят на ближайшую пустую строку, хотя такая строка в новой версии есть?
   Ответ: пустых строк в файле много, любая была бы случайным выбором; комментарий остаётся на месте с `moved`, и человек
   сам проверяет его.
   Строки: `src/main/github/pr-review-draft.ts:196-198`
2. Что test проверяет кроме отметки `moved` и зачем?
   Ответ: что строка комментария осталась 3: с mutant-ом комментарий уезжает на строку 5, и одной отметки мало, чтобы
   увидеть, куда он ушёл бы на GitHub.
   Строки: `test/unit/pr-review-draft-format.test.ts:239-241`

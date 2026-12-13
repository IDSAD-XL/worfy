# Code story — mutation-2026-12-13-r6 01: Сообщение агента не пропадает после tool-а и служебного текста

Kind: pr · Epic: mutation-2026-12-13-r6 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл двух выживших mutant-ов в `foldTranscript` (`src/renderer/session/fold.ts`), который
собирает строки Session view. H1: убран сброс `streamingText = null` после того, как целый блок заменил потоковую
строку (`:181`). Тогда в одном ходе delta A → text A → tool_use → delta B → text B кусок B дописывается в законченную
строку A, text B её заменяет, и сообщение A пропадает. M3: `event.synthetic ? null : streamingText` → `streamingText`
(`:175`): служебный текст SDK посреди потока заменяет недописанный ответ модели. Test-ы оставались зелёными: test
блока `foldTranscript` проверяет одну потоковую строку, и ни один test не передаёт `synthetic: true`. Ticket — только
test-ы; код верен, правки кода нет.

- Требование: [Что происходит](../issues/01-сообщение-агента-не-пропадает-после-tool-а-и-служебного-текста.md#что-происходит)

## 2. Второе сообщение хода открывает свою строку

Code: `test/unit/session-view.test.tsx:71-76` · key lines: 72, 73, 74

```ts
  it('keeps a finished message when the next one streams after a tool call in the same turn', () => {
    const items = foldTranscript([delta('A '), delta('part'), text('A whole'), toolUse('t1', 'Read', {}), delta('B '), delta('part'), text('B whole')])
    expect(items.map((item) => item.kind)).toEqual(['text', 'tools', 'text'])
    expect(items[0]).toMatchObject({ kind: 'text', text: 'A whole', streaming: false })
    expect(items[2]).toMatchObject({ kind: 'text', text: 'B whole', streaming: false })
  })
```

- Что делает: прогоняет через `foldTranscript` два потоковых сообщения одного хода с вызовом tool-а между ними и ждёт
  три строки: `A whole`, строку `tools`, `B whole`, обе текстовые законченные.
- Почему здесь: Ticket называет этот файл, блок `foldTranscript` и готовые helper-ы `delta`, `text`, `toolUse`.
- Без него: mutant H1 выживает — ветка `tool_use` `streamingText` не трогает, и только сброс в ветке `text` не даёт
  delta B попасть в строку A.
- Требование: [Что делаем, п. 1](../issues/01-сообщение-агента-не-пропадает-после-tool-а-и-служебного-текста.md#что-делаем)
- Риски и пробелы test-ов: два сообщения подряд без tool-а между ними и тот же сценарий для `thinking`
  (`streamingThinking`) не проверены.

## 3. Служебный текст SDK не трогает потоковую строку

Code: `test/unit/session-view.test.tsx:78-83` · key lines: 79, 81, 82

```ts
  it("puts the SDK's synthetic text on its own row and leaves the streaming message as it is", () => {
    const items = foldTranscript([delta('part'), text('service', { synthetic: true })])
    expect(items.map((item) => item.kind)).toEqual(['text', 'text'])
    expect(items[0]).toMatchObject({ kind: 'text', text: 'part', streaming: true })
    expect(items[1]).toMatchObject({ kind: 'text', text: 'service', synthetic: true })
  })
```

- Что делает: посреди потока приходит целый блок с `synthetic: true`; test ждёт, что потоковая строка `part` осталась
  как была (`streaming: true`), а служебный текст встал отдельной строкой.
- Почему здесь: Ticket, п. 2; это первый test файла, который передаёт `synthetic: true`.
- Без него: mutant M3 выживает, и служебный текст молча заменяет недописанный ответ модели.
- Требование: [Что делаем, п. 2](../issues/01-сообщение-агента-не-пропадает-после-tool-а-и-служебного-текста.md#что-делаем)
- Риски и пробелы test-ов: что поток после служебного текста продолжает дописываться в строку `part`, не проверено.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/unit/session-view.test.tsx`: с mutant-ом H1 — exit 1, красный test шага 2; с
mutant-ом M3 — exit 1, красный test шага 3; без mutant-ов — exit 0, 100 из 100. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему test шага 2 ставит вызов tool-а между сообщениями, а не просто два сообщения подряд?
   Ответ: так ходит модель в реальном ходе, и ветка `tool_use` не сбрасывает `streamingText`; поэтому строку A от
   куска B защищает только сброс в ветке `text`, и его отсутствие видно как пропавшая строка A.
   Строки: `test/unit/session-view.test.tsx:71-76`
2. Почему в test-е шага 3 первая строка должна остаться `streaming: true`?
   Ответ: служебный текст не завершает ответ модели; если бы он занял потоковую строку, она стала бы законченной с
   чужим текстом, а ответ модели пропал бы.
   Строки: `test/unit/session-view.test.tsx:78-83`

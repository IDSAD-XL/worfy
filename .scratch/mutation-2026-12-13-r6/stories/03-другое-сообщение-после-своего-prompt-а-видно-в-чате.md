# Code story — mutation-2026-12-13-r6 03: Другое сообщение после своего prompt-а видно в чате

Kind: pr · Epic: mutation-2026-12-13-r6 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Store событий Session-ов показывает отправленный prompt сразу и запоминает его текст как ожидаемое эхо. Claude Code
потом присылает ту же user notice ещё раз, и store её выбрасывает. Прогон mutation testing нашёл выжившего mutant-а M2:
без сравнения текста (`&& event.text === log.echo`, `src/renderer/session/store.ts:549`) выбрасывается первая
любая user notice после prompt-а. Test эха присылал только само эхо, поэтому test-ы оставались зелёными. Ticket —
только test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/03-другое-сообщение-после-своего-prompt-а-видно-в-чате.md#что-происходит)

## 2. Чужая user notice до эха остаётся, эхо — нет

Code: `test/unit/session-store.test.tsx:256-260` · key lines: 258, 259

```tsx
  it('a user notice with other text that comes before the echo of the prompt is shown, and the echo is not', async () => {
    const { accept, shown } = await open()
    accept(A, { type: 'notice', kind: 'user', text: 'b', at: 1 }, { type: 'notice', kind: 'user', text: 'go', at: 1 })
    expect(shown(A)).toEqual(['notice: go', 'notice: b'])
  })
```

- Что делает: `open()` уже отправил Session A `prompt('go')`, так что ожидаемое эхо — `go`. Потом приходит user notice
  `b` и только за ней эхо `go`. В чате ждём строку prompt-а и `b`, без второго `go`.
- Почему здесь: Ticket называет этот файл, блок `an event that is not a delta` и helper `open()`; почему другая
  notice может прийти раньше эха, ticket объясняет так: из второго окна, с Linked machine, из очереди.
- Без него: с M2 notice `b` выбрасывается вместо эха, а настоящее эхо встаёт вторым `go`; test-ы зелёные.
- Требование: [Что делаем](../issues/03-другое-сообщение-после-своего-prompt-а-видно-в-чате.md#что-делаем)
- Риски и пробелы test-ов: notice другого вида (не `user`) до эха не проверена; эхо после `result` (когда ожидание
  уже сброшено) этот test тоже не трогает.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/unit/session-store.test.tsx`: с mutant-ом M2 — exit 1, красный только новый
test; с mutant-ом «любое событие сбрасывает ожидание эха» (`echo: null` вместо
`echo: event.type === 'result' ? null : log.echo`, `store.ts:556`) — exit 1, красный тоже только новый test; без
mutant-ов — exit 0, 36 из 36. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему в test-е notice `b` идёт раньше эха, а не после него?
   Ответ: после эха ожидание уже сброшено, и `b` показывается при любом коде; только до эха M2 принимает `b` за эхо
   и выбрасывает её.
   Строки: `test/unit/session-store.test.tsx:256-260`
2. Почему test ждёт ровно один `notice: go`, а не просто наличие `notice: b`?
   Ответ: с ошибочным сбросом ожидания `b` тоже видна, но эхо `go` встаёт второй раз; только полный список ловит и
   пропажу `b`, и повтор эха.
   Строки: `test/unit/session-store.test.tsx:256-260`

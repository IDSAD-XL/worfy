# Code story — worfy-polish 264: `chokidar-close.test.ts` краснеет под нагрузкой: turn раньше первого closer-а

Kind: pr · Epic: worfy-polish · Ticket: 264 · PR: #3211 · Language: ru

## 1. Что было не так

Test про закрытие handle-ов порциями требовал, чтобы первый turn event loop пришёл после первого медленного closer-а.
На загруженном Mac он приходил раньше, и test падал: «expected 0 to be greater than 0».

- Требование: [Что происходит](../issues/264-chokidar-close-test-под-нагрузкой.md#что-происходит)

## 2. Код, который test проверяет (не менялся)

Code: `src/main/chokidar-close.ts:64-68` · key lines: 65

```ts
  for (const closer of closers) {
    if (performance.now() - sliceStart >= CLOSE_SLICE_MS) {
      await nextTurn()
      sliceStart = performance.now()
    }
```

- Что делает: когда порция заняла `CLOSE_SLICE_MS` (10 мс), отдаёт event loop перед следующим closer-ом.
- Почему здесь: первым в списке стоит настоящий handle папки. Под нагрузкой он один занимает больше 10 мс, и turn
  приходит до первого closer-а test-а. Это правильное поведение.
- Без него: закрытие многих handle-ов держит main одним блоком (worfy-polish 250).
- Требование: [Что происходит](../issues/264-chokidar-close-test-под-нагрузкой.md#что-происходит)
- Риски и пробелы test-ов: код не менялся; test проверяет его тремя mutant-ами, см. «Как проверено».

## 3. Test записывает каждый turn

Code: `test/unit/chokidar-close.test.ts:82-89` · key lines: 88, 89

```ts
    // One 'turn' entry for every turn of the event loop, until the close is over.
    let closing = true
    const turn = () => {
      log.push('turn')
      if (closing) setImmediate(turn)
    }
    setImmediate(turn)
    await closeForGood(watcher).finally(() => (closing = false))
```

- Что делает: `turn` ставит себя снова, пока закрытие не кончилось, при отказе тоже.
- Почему здесь: одна запись `turn` не отличает «отдал event loop один раз» от «отдаёт после каждой порции».
- Без него: проходил бы код, который отдаёт event loop один раз до цикла, а потом закрывает всё блоком.
- Требование: [Что делаем](../issues/264-chokidar-close-test-под-нагрузкой.md#что-делаем)
- Риски и пробелы test-ов: на Windows проверен только job-ами CI.

## 4. Предел между двумя turn-ами

Code: `test/unit/chokidar-close.test.ts:91-94` · key lines: 94

```ts
    // Two closers fill a slice, on a loaded machine too: never more than two of them between two turns. A turn may
    // come before the first one: the folder's own handle closes ahead of them and can fill a slice alone.
    const runs = log.join(' ').split('turn').map((run) => run.split(' ').filter(Boolean).length)
    expect(Math.max(...runs)).toBeLessThanOrEqual(2)
```

- Что делает: между соседними turn-ами не больше двух closer-ов.
- Почему здесь: closer занимает не меньше 5 мс, два заполняют порцию; нагрузка может только удлинить их.
- Без него: test либо зависит от нагрузки, либо пропускает закрытие одним блоком.
- Требование: [Готово, когда](../issues/264-chokidar-close-test-под-нагрузкой.md#готово-когда)
- Риски и пробелы test-ов: порция немного длиннее 10 мс test-ом не ловится, как и раньше.

## 5. Что сознательно не меняли

`src/main/chokidar-close.ts` и `CLOSE_SLICE_MS`. Тот же PR заводит ticket 265 про macOS e2e, его код здесь не меняется.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/chokidar-close.test.ts` — exit 0, 5 passed.
- Временные правки кода: первый handle 15 мс — exit 0; без `await nextTurn()`, turn только до цикла, один turn на всё
  закрытие — exit 1.

## Проверить себя

1. Почему turn раньше первого closer-а test-а — не дефект?
   - Ответ: настоящий handle папки закрывается первым и под нагрузкой сам занимает порцию.
   - Строки: `src/main/chokidar-close.ts:65`

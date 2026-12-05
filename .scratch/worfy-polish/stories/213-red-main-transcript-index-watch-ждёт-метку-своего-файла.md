# Code story — worfy-polish 213: Красный `main`: contract test настоящего watch индекса транскриптов ждёт любую метку, а не метку своего файла

Kind: pr · Epic: worfy-polish · Ticket: 213 · PR: - · Language: ru

## 1. Что было не так

Push run `main` 47490441049 упал на `test/contract/transcript-index.test.ts:338`: в ответе индекса не было
дописанной строки `msg_watched`. Test ждал `index.pending > 0`, то есть любую метку. FSEvents на macOS приносит
события копии fixture (`datedHome`) с задержкой, уже после старта watch. Они метят другие файлы, а событие файла S1
иногда приходит следующей пачкой. Диагностика (запись путей, которые сообщил watch) показала такие события в 9 из 10
запусков, и путь S1 в пачке стоял последним.

- Требование: [Что происходит](../issues/213-red-main-transcript-index-watch-ждёт-метку-своего-файла.md#что-происходит)

## 2. Watch считается: один старт, ни одного сбоя

Code: `test/contract/transcript-index.test.ts:340-353` · key lines: 347,349

```ts
    // The real watch, counted: started once and never failed, the index sweeps at the first question only (SWEEP_MS
    // is far off), so a later answer holds the appended line only if an event marked its file.
    let starts = 0
    let failures = 0
    const index = new TranscriptIndex({
      home: claude,
      watch: (root, changed, failed) => {
        starts++
        return watchRecursive(root, changed, (error) => {
          failures++
          failed(error)
        })
      },
    })
```

- Что делает: оборачивает настоящий `watchRecursive` и считает его старты и сбои.
- Почему здесь: Ticket называет этот test. Индекс делает sweep (заново листает и статит всё) при старте watch и после
  его сбоя. Если watch стартовал один раз и не падал, строку мог принести только event.
- Без него: повтор чтения в `vi.waitFor` мог бы пройти через sweep после перезапуска watch, и test не проверял бы watch.
- Требование: [Что строить](../issues/213-red-main-transcript-index-watch-ждёт-метку-своего-файла.md#что-строить)
- Риски и пробелы test-ов: правило «sweep не чаще SWEEP_MS» этот test не проверяет: его держит test «a lost event is
  caught by the sweep» с поддельными часами.

## 3. Ожидание ответа со строкой вместо ожидания любой метки

Code: `test/contract/transcript-index.test.ts:358-371` · key lines: 361,364,369,370

```ts
      // FSEvents delivers the events of the fixture's own copy (datedHome) late, after the watch has started: they
      // mark the other files first, and the event of this file may come in a later batch (worfy-polish ticket 213).
      // So the wait is for the answer that holds the line, not for any mark.
      const read = await vi.waitFor(
        async () => {
          const answer = await throughIndex(index, claude, WEEK_INPUT)
          expect(answer.usage.map((record) => record.id)).toContain('msg_watched')
          return answer
        },
        { timeout: ms(10_000), interval: 20 },
      )
      expect(starts).toBe(1)
      expect(failures).toBe(0)
      expect(read).toEqual(await fromTheStart.transcripts(claude, WEEK_INPUT))
```

- Что делает: задаёт индексу вопрос, пока ответ не содержит `msg_watched`. Timeout и интервал те же, что у прежнего
  ожидания.
- Почему здесь: Ticket требует ждать нужное условие, без пауз и без больших timeout-ов. Чтение без метки дешёвое:
  индекс отвечает из того, что хранит.
- Без него: при чужих поздних метках чтение шло раньше события S1. С событием S1, задержанным на 300 ms, прежнее
  ожидание падает с той же ошибкой, что в CI.
- Требование: [Что строить](../issues/213-red-main-transcript-index-watch-ждёт-метку-своего-файла.md#что-строить)
- Риски и пробелы test-ов: если событие S1 не придёт за 10 s, test красный: это и есть отказ watch.

## 4. Что сознательно не меняли

Код индекса (`src/main/usage/transcript-index/index.ts`) не менялся: событие не теряется. `list` и `stat` снимают метку
до чтения, а событие во время чтения ставит её снова. Ожидание «пока утихнут события копии fixture» не делали: у
FSEvents нет сигнала, что пачки кончились, это была бы пауза.

## 5. Как проверено

- С событием S1, задержанным на 300 ms (временная правка, не в commit-е): прежнее ожидание — exit 1, 5 из 5 красные;
  новое — exit 0.
- `node scripts/vitest-electron.mjs test/contract/transcript-index.test.ts -t "watch of the file system" --repeats 29 --retry 0` — exit 0, 30 запусков.
- 13 contract файлов модуля — exit 0, 217 passed. `pnpm typecheck`, `pnpm lint` — exit 0.
- Mutant: `mark()` игнорирует события — test красный.

## Проверить себя

1. Почему недостаточно ждать `index.pending > 0`?
   - Ответ: метку ставят и поздние события копии fixture для других файлов. Тогда чтение идёт до события S1 и S1 не
     перечитывается.
   - Строки: `test/contract/transcript-index.test.ts:361`
2. Что мешает повтору чтения пройти без watch?
   - Ответ: проверка одного старта и ни одного сбоя watch. Без перезапуска индекс не делает sweep раньше SWEEP_MS,
     значит строку принесла метка события.
   - Строки: `test/contract/transcript-index.test.ts:369`

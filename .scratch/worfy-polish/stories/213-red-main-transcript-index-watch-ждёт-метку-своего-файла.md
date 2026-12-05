# Code story — worfy-polish 213: Красный `main`: contract test настоящего watch индекса транскриптов ждёт любую метку, а не метку своего файла

Kind: pr · Epic: worfy-polish · Ticket: 213 · PR: - · Language: ru

## 1. Что было не так

Push run `main` 47490441049 упал на `test/contract/transcript-index.test.ts:338`: в ответе индекса не было
дописанной строки `msg_watched`. Test ждал `index.pending > 0`, то есть любую метку. FSEvents на macOS приносит
события копии fixture (`datedHome`) с задержкой, уже после старта watch. Они метят другие файлы, а событие файла S1
иногда приходит следующей пачкой. Диагностика (запись путей, которые сообщил watch) показала такие события в 9 из 10
запусков, и путь S1 в пачке стоял последним.

- Требование: [Что происходит](../issues/213-red-main-transcript-index-watch-ждёт-метку-своего-файла.md#что-происходит)

## 2. Обёртка watch записывает пути и прячет от индекса события S5

Code: `test/contract/transcript-index.test.ts:340-363` · key lines: 354,355,358

```ts
    // The real watch, with the paths it reports recorded. The events of S5's transcript are held back from the index:
    // a line appended there is read only by a sweep, so an answer without it shows the appended line of S1 came by the
    // mark of an event, not by a sweep.
    const S5_FILE = join(claude, 'projects', '-work-acme-shop--claude-worktrees-05', `${S5}.jsonl`)
    const reported: (string | null)[] = []
    let starts = 0
    let failures = 0
    const index = new TranscriptIndex({
      home: claude,
      watch: (root, changed, failed) => {
        starts++
        return watchRecursive(
          root,
          (path) => {
            reported.push(path)
            if (path !== S5_FILE) changed(path)
          },
          (error) => {
            failures++
            failed(error)
          },
        )
      },
    })
```

- Что делает: оборачивает настоящий `watchRecursive`. Записывает каждый путь, который он сообщил, и не передаёт индексу
  события transcript-а S5. Считает старты и сбои watch.
- Почему здесь: Ticket называет этот test. Review раунда 1 показал: если ждать только ответ со строкой, проходят watch,
  который сообщает одни `null`, и sweep на каждом вопросе. Файл S5 индекс может перечитать только по sweep:
  его событий индекс не получает.
- Без него: строка S1 могла прийти через sweep, и test не проверял бы, что watch назвал файл.
- Требование: [Что строить](../issues/213-red-main-transcript-index-watch-ждёт-метку-своего-файла.md#что-строить)
- Риски и пробелы test-ов: путь сравнивается строкой. Это верно, пока watch строит путь через `join(root, name)` от
  того же `claude`, а `base` в test-е уже прошёл через `realpath`.

## 3. Ожидание ответа со строкой и проверки после него

Code: `test/contract/transcript-index.test.ts:368-391` · key lines: 369,377,383,388

```ts
      const expected = await fromTheStart.transcripts(claude, WEEK_INPUT)
      await appendFile(S5_FILE, line('msg_unmarked').replace(S1, S5))
      await utimes(S5_FILE, WRITTEN, WRITTEN)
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
      // Late events of the fixture's copy may be among the paths too: S1's must be one of them.
      expect(reported).toContain(S1_FILE(claude))
      expect(starts).toBe(1)
      expect(failures).toBe(0)
      // An event without a path (a dropped batch, e.g. a ReadDirectoryChangesW overflow) is a sweep by design, and a
      // sweep reads S5 too: only without one does the answer prove that no sweep brought the lines.
      if (!reported.includes(null)) {
        expect(read.usage.map((record) => record.id)).not.toContain('msg_unmarked')
        expect(read).toEqual(expected)
      }
```

- Что делает: ожидаемый ответ снимается до строки в S5. Потом в S5 дописывается `msg_unmarked`. Чтение повторяется,
  пока ответ не содержит `msg_watched`, с прежними timeout-ом и интервалом. Затем test требует: путь S1 есть среди сообщённых путей;
  если watch не сообщил событие без пути (оно по замыслу — sweep), `msg_unmarked` в ответе нет и ответ равен ожидаемому.
- Почему здесь: Ticket требует ждать нужное условие, без пауз и без больших timeout-ов. Путь S1 должен быть среди
  путей, а не единственным: поздние события копии fixture приходят на macOS тоже.
- Без него: при чужих поздних метках чтение шло раньше события S1. С событием S1, задержанным на 300 ms, прежнее
  ожидание падает с той же ошибкой, что в CI.
- Требование: [Готово, когда](../issues/213-red-main-transcript-index-watch-ждёт-метку-своего-файла.md#готово-когда)
- Риски и пробелы test-ов: что событий без имени файла не бывает, test не утверждает. Документация Node не обещает
  имя на всех системах, такая проверка стала бы новым flaky test-ом.

## 4. Что сознательно не меняли

Код индекса не менялся: событие не теряется. Метка снимается до чтения (`src/main/usage/transcript-index/index.ts:218`
в `list`, `:236` в `stat`), а событие во время чтения ставит её снова. Ожидание «пока утихнут события копии fixture» не
делали: у FSEvents нет сигнала, что пачки кончились, это была бы пауза.

## 5. Как проверено

- С событием S1, задержанным на 300 ms (временная правка, не в commit-е): прежнее ожидание — exit 1, 5 из 5 красные;
  новое — exit 0.
- `node scripts/vitest-electron.mjs test/contract/transcript-index.test.ts -t "watch of the file system" --repeats 29 --retry 0` — exit 0, 30 запусков.
- 13 contract файлов модуля — exit 0, 217 passed. `pnpm typecheck`, `pnpm lint` — exit 0.
- Mutant-ы, каждый — exit 1: `mark()` игнорирует события; `changed(null)` в `watch.ts:18` (пути S1 среди сообщённых
  нет); sweep на каждом `begin()` в `index.ts:180` (в ответе есть `msg_unmarked`; проверка пути S1 тоже красная).

## Проверить себя

1. Почему недостаточно ждать `index.pending > 0`?
   - Ответ: метку ставят и поздние события копии fixture для других файлов. Тогда чтение идёт до события S1 и S1 не
     перечитывается.
   - Строки: `test/contract/transcript-index.test.ts:374`
2. Зачем дописывать строку в S5, если ждём строку S1?
   - Ответ: события S5 индексу не передаются, поэтому `msg_unmarked` может прочесть только sweep. Если её нет в ответе,
     строку S1 принесла метка события, а не sweep.
   - Строки: `test/contract/transcript-index.test.ts:355`, `test/contract/transcript-index.test.ts:383`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of PR #2672 (worfy-polish 213: fix-forward of the red main), head 2f5e3a5be, depth low, one lens (correctness) on the delta ec6e684c8..791abd3da, plus a narrow orchestrator change on top.
> - Both round-1 mutants are now red: `changed(null)` in watch.ts:18 (S1 is not among the reported paths) and a sweep on every begin() (index.ts:180; also red in the neighbours :269 and :296). At 791abd3da the test is 10/10 green.
> - The S5 check (its events are held back; a line appended there must not appear) cannot be met by a legitimate read within the wait: the sweep timer is 15 minutes (SWEEP_MS) with real clocks, the watch starts once and never fails, the first sweep runs before the append, folder-level events re-list names without resetting S5's stamp, and the wrapper compares the realpath-based S5 path exactly.
> - The reviewer's one low — an event without a path is a sweep by design (e.g. a ReadDirectoryChangesW overflow) and would read S5, making the test red — is closed by the orchestrator in 2227f5b2a: the no-sweep checks run only when no pathless event was reported; `S1 among the reported paths` still kills the `changed(null)` mutant (shown: exit 1). Code story fragment updated in 2f5e3a5be (story-check ok). The transcript-index contract test 10/10 exit 0; eslint on the file exit 0.
> - No timeout raised (`ms(10_000)`, interval 20), no sleep.
>
> Review depth: low — ticket «Кто:» line
> Review tokens: 142144

# Code story — worfy-perf 15: Чтение transcript-а, которое один раз не удалось, повторяется; test-ы кэшей тикетов 04 и 07

Kind: pr · Epic: worfy-perf · Ticket: 15 · PR: - · Language: ru

## 1. Что было не так

Reader файлов Subagent-ов запоминал stamp файла до чтения. Если чтение один раз падало (EMFILE), вопрос отвечал ошибкой,
а каждый следующий видел тот же stamp, считал файл прочитанным и отвечал без недостающих строк: законченный Subagent
оставался незаконченным, линия Binding-а уходила с Canvas. Кроме того, восемь мутантов кэшей тикетов 04 и 07 не делали
красным ни один test.

- Требование: [Что происходит](../issues/15-неудачное-чтение-transcript-а-повторяется.md#что-происходит)

## 2. Запись файла помнит, что она не дочитана

Code: `src/main/usage/transcript-index/agents.ts:426-446` · key lines: 427, 429, 446

```ts
      const stamp = await this.fs.stat(path)
      if (sameStamp(record.stamp, stamp) && !record.unread) return record
      record.stamp = stamp
      record.unread = true
      record.gen = ++this.gen
      if (stamp === null || !stamp.isFile) {
        if (record.cursor !== undefined) parse.reset(record)
        record.cursor = undefined
        record.unread = false
        return record
      }
      for (;;) {
        const chunk = await this.tail(path, record.cursor, { maxBytes: TAIL_CHUNK_BYTES })
        this.read += chunk.bytesRead
        if (chunk.reset) parse.reset(record)
        record.cursor = chunk.cursor
        if (chunk.lines.length > 0) parse.take(record, chunk.lines)
        if (!chunk.more) break
        await slice()
      }
      record.unread = false
```

- Что делает: `unread` ставится до первой порции и снимается после последней. Пока он стоит, вопрос читает файл и при
  прежнем stamp-е — с cursor-а после последней разобранной строки.
- Почему здесь: тикет называет `lines` этого файла. Stamp по-прежнему берётся до чтения: этого требует пункт 3 тикета.
- Без него: одно упавшее чтение оставляет ответ неполным до следующего изменения файла.
- Требование: [Что строить, пункты 1 и 3](../issues/15-неудачное-чтение-transcript-а-повторяется.md#что-строить)
- Риски и пробелы test-ов: если файл не читается постоянно, каждый вопрос о нём отвечает ошибкой, раньше ошибкой
  отвечал только первый. Исключение из самого разбора строк не проверяется: парсеры на плохую строку не падают.

## 3. Ошибка чтения meta-файла — не «meta нет»

Code: `src/main/usage/transcript-index/agents.ts:396-413` · key lines: 397, 405, 406, 413

```ts
      const same = sameStamp(meta.stamp, stamp)
      if (same && !meta.unread) return meta
      let value: unknown = null
      let unread = false
      if (stamp !== null && stamp.isFile && stamp.size <= META_MAX_BYTES) {
        try {
          value = JSON.parse(await this.readMeta(path)) as unknown
        } catch (error) {
          // Missing, half written or not JSON: the Subagent is shown from what else is known.
          unread = !(error instanceof SyntaxError) && !isMissing(error)
          if (unread) value = meta.meta
        }
      }
      meta.stamp = stamp
      meta.unread = unread
      meta.meta = value
      // Failed again with nothing else changed: the answers stay as they are.
      if (!same || !unread) meta.gen = ++this.gen
```

- Что делает: ошибка чтения, кроме отсутствия файла, оставляет прежнее значение и просит читать снова; не-JSON и
  отсутствующий файл по-прежнему дают «нет meta».
- Почему здесь: тикет называет `meta` этого файла и то, что недописанный и отсутствующий файл значат прежнее. Почему
  при ошибке остаётся прежнее значение, а не пусто — не записано.
- Без него: Subagent оставался без данных meta до изменения её файла или перезапуска worker-а.
- Требование: [Что строить, пункт 2](../issues/15-неудачное-чтение-transcript-а-повторяется.md#что-строить)
- Риски и пробелы test-ов: ошибку даёт параметр `readMeta`, а не файловая система. При первом чтении meta не
  показывается, пока чтение не удастся.

## 4. Тот же дефект в stamp-ах и списках индекса

Code: `src/main/usage/transcript-index/index.ts:225-234` · key lines: 228, 230

```ts
    let stamp: Stamp | null
    try {
      stamp = await this.statFile(file)
    } catch (error) {
      // As for a folder: the next question states it.
      this.stamps.delete(key)
      throw error
    }
    this.stamps.set(key, { stamp, sweep })
    return stamp
```

- Что делает: при ошибке `stat` забывает stamp файла, и следующий вопрос берёт его заново; в `list` над ним — то же.
- Почему здесь: метка изменения снимается до чтения, поэтому после ошибки старый stamp выглядел верным; тикет велит
  исправить тот же дефект в остальных файлах папки.
- Без него: изменение файла, чей `stat` упал после события, не видно до следующего события или полной проверки.
- Требование: [Что строить, пункт 4](../issues/15-неудачное-чтение-transcript-а-повторяется.md#что-строить)
- Риски и пробелы test-ов: два вопроса об одном файле, из которых один упал, могут взять stamp лишний раз.

## 5. Проверка ссылки до `stat` теперь под test-ом

Code: `src/main/workflow/reader.ts:568-574` · key lines: 569, 570

```ts
    // The link check comes first, as for a read: a stat through a link to a share would contact that host.
    if (await away(path)) return null
    const now = await fs.stat(path)
    const kept = now === null ? null : cache.get(scratch, headingsKey, path, now)
    if (kept !== null) {
      seen.set(path, { ...now!, facts: kept })
      return kept
```

- Что делает: код не менялся. Фиктивные файловые системы двух test-ов получили `stat`, и test-ы требуют, чтобы о
  Ticket-е за ссылкой на share `stat` не спрашивали.
- Почему здесь: тикет называет эту проверку; без `stat` у фиктивной системы test-ы с правилами путей Windows обходили кэш.
- Без него: `stat` через ссылку на `\\host\share` на Windows обращается к этому host-у с учётными данными пользователя.
- Требование: [Test-ы](../issues/15-неудачное-чтение-transcript-а-повторяется.md#test-ы)
- Риски и пробелы test-ов: настоящие ссылки на share проверяет только test для Windows.

## 6. Что сознательно не меняли

`store.ts` при ошибке чтения в начале отбрасывает сохранённый разбор файла: файл разбирается заново, ответ верный.
`TicketCache`, `TranscriptCache.grow` и `run-reads.ts` этого дефекта не имеют.

- Требование: [Что строить, пункт 4](../issues/15-неудачное-чтение-transcript-а-повторяется.md#что-строить)

## 7. Как проверено

- Новый файл test-ов с `agents.ts` и `index.ts` из `origin/main`: exit 1, 9 упали, 6 прошли; с исправлением — exit 0.
- 14 файлов unit и contract test-ов модулей — exit 0; `pnpm lint`, `pnpm typecheck`, gate fast — exit 0.
- 22 запуска с мутантами — все красные.

- Требование: [Готово, когда](../issues/15-неудачное-чтение-transcript-а-повторяется.md#готово-когда)

## Проверить себя

1. Упала вторая порция чтения transcript-а. С какого места читает следующий вопрос и почему строки первой порции не
   разберутся дважды?
   - Ответ: с cursor-а после последней разобранной строки: он сдвигается вместе с разбором каждой порции, а `unread`
     остаётся `true`, поэтому прежний stamp чтение не останавливает.
   - Строки: `src/main/usage/transcript-index/agents.ts:426-446`
2. Почему stamp не запоминается после чтения, ведь тогда признак `unread` был бы не нужен?
   - Ответ: запись, пришедшая между чтением и таким `stat`, попала бы в stamp, но не в прочитанное, и следующий вопрос
     её бы пропустил.
   - Строки: `src/main/usage/transcript-index/agents.ts:426-428`
3. Meta-файл не читается два вопроса подряд, больше ничего не изменилось. Что получит спрашивающий во второй раз?
   - Ответ: версию, которая у него уже есть, без ответа: при повторной ошибке с тем же stamp-ом `gen` не растёт.
   - Строки: `src/main/usage/transcript-index/agents.ts:396-413`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Review depth medium (one reviewer, correctness and the tests of the fix), PR head 95be43c0f.
>
> - The defect (agents.ts: the stamp of a file stored before it is read) was found by two post-merge reviewers of #2501 and is fixed: after a failed read every later question answers like a reader that never failed.
> - Property test of the reviewer: 120 seeds, 1680 comparisons with a fresh reader, 7476 injected failures (stat, listing, meta, chunk reads before and after a chunk; append, truncate, replace, remove, questions in parallel, a new reader instead of a restarted worker): no difference, exit 0.
> - 14 mutants, 13 red; the survivor is on a line this PR does not change (agents.ts:448).
> - No busy loop: one attempt per question. A repeated error does not change the answer's version.
> - `pnpm typecheck`, `pnpm lint`, the named test files, story-check and evidence-check exit 0; merge-tree with origin/main exit 0.
>
> Low, not blocking:
> - agents.ts:427: a Subagent file that can never be read (EACCES) answers every question about its Session with an error, as before #2501; in main it erred once and then gave an incomplete answer. The user sees the previous state and a console error, not wrong data.
> - docs/features/limits-ledger.md:203 does not name the failed read of a Subagent file.
>
> Not checked: a real worker thread at a failure, Windows, e2e, the full suite (CI decides).
>
> Review depth: medium — the ticket's line
> Review tokens: 153529

Code: `docs/features/limits-ledger.md:203-203` · key lines: 203

```md
inotify on Linux) tells it which files changed; only those, and one whose last stat or listing failed, are stated and
```

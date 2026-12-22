# Code story — audit-2026-12-21 08: Сохранённый индекс transcript-ов грузится без RangeError и откладывается при ошибке; cache-и Subagent-ов чистятся

Kind: pr · Epic: audit-2026-12-21 · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Индекс transcript-ов читает сохранённые файлы один раз, до первого ответа, и помнит promise этого чтения. Если `load`
одного файла бросал, `read()` отклонялся, и с тем же отказом отвечал каждый следующий вопрос; файл оставался на месте,
и после restart-а всё повторялось. Бросал он на длинном transcript-е: сохранённые строки шли в `push` одним spread-ом.
Сам spread к началу работы уже убран в `main` (PR #3153), здесь добавлен contract test на весь путь загрузки. Отдельно:
cache-и Subagent-ов в `agents.ts` не чистились никогда.

- Требование: [Что происходит](../issues/08-сохранённый-индекс-transcript-ов-грузится-без-rangeerror-и-откладывается-при-ошибке.md#что-происходит)

## 2. Ошибка загрузки — это битый файл, а не отказ индекса

Code: `src/main/usage/transcript-index/store.ts:262-271` · key lines: 264, 265, 268, 269

```ts
        let value: unknown = null
        try {
          value = growing?.load?.(parse.value) ?? null
        } catch {
          // Set aside below: a load that threw out of here would fail this question and every one after it.
        }
        if (growing === null || value === null || parse.cursor === undefined) {
          broken = true
          break
        }
```

- Что делает: `load`, который бросил, даёт то же `null`, что и `load`, который отверг данные; дальше срабатывает готовая ветка `broken` — файл уходит в `set-aside/` с причиной «a parse in it does not load», его transcript читается заново.
- Почему здесь: п. 2 «Что делаем» называет `load` внутри `try` и `setAside` с этой причиной; `store.ts` есть в «Где в коде».
- Без него: один файл, который не грузится, отнимает ответы у всего индекса до конца работы приложения.
- Требование: [Что делаем, п. 2](../issues/08-сохранённый-индекс-transcript-ов-грузится-без-rangeerror-и-откладывается-при-ошибке.md#что-делаем)
- Риски и пробелы test-ов: test заставляет бросить разбор первого загружаемого файла. Отказ самой файловой системы (`removeFile` устаревшего файла на Windows) по-прежнему отклоняет `read()`: в Ticket-е этого нет.

## 3. 200 000 сохранённых строк грузятся

Code: `test/contract/transcript-index-store.test.ts:195-203` · key lines: 196, 200, 201

```ts
    // Lines no fact and no response is made of: the answer stays the one from the transcript.
    while (lines.length < 200_000) lines.push('{"type":"progress"}')
    await writeFile(path, JSON.stringify(kept))
    const warnings: string[] = []
    const next = saved(claude, folder, warnings)
    const answer = await next.ask()
    expect(warnings).toEqual([])
    expect(next.reads).toEqual([])
    expect(answer).toEqual(await fromTheStart(claude))
```

- Что делает: дописывает в сохранённый разбор Session (и отдельно Subagent-а) строки до 200 000, грузит индекс и требует: ни предупреждения, ни чтения transcript-а, ответ прежний.
- Почему здесь: п. 1 «Готово, когда»; файл test-а назван в «Тесты».
- Без него: возврат spread-а заметил бы только unit test разбора, а не test сохранённого индекса.
- Требование: [Готово, когда, п. 1](../issues/08-сохранённый-индекс-transcript-ов-грузится-без-rangeerror-и-откладывается-при-ошибке.md#готово-когда)
- Риски и пробелы test-ов: со spread-ом и без `try` test падает с `RangeError: Maximum call stack size exceeded`; со spread-ом и с `try` — на предупреждении о файле, который отложен.

## 4. Когда файлы Session вышли за горизонт

Code: `src/main/usage/transcript-index/agents.ts:203-208` · key lines: 205

```ts
function writtenSince({ threads, agents, journals, metas }: SessionRecords, horizon: number): boolean {
  for (const records of [threads, agents, journals, metas]) {
    for (const { stamp } of records.values()) if (stamp != null && stamp.mtimeMs >= horizon) return true
  }
  return false
}
```

- Что делает: говорит, есть ли у Session хоть один файл (transcript, Subagent, journal, meta), записанный не раньше горизонта.
- Почему здесь: п. 3 «Что делаем» просит удалять записи файлов старше горизонта индекса; `HORIZON_MS` взят из `store.ts`, второго числа нет.
- Без него: решение пришлось бы принимать по каждому файлу, и старый Subagent живой Session читался бы заново при каждом вопросе.
- Требование: [Что делаем, п. 3](../issues/08-сохранённый-индекс-transcript-ов-грузится-без-rangeerror-и-откладывается-при-ошибке.md#что-делаем)
- Риски и пробелы test-ов: test-ы двигают часы, а не время файлов; Session, у которой старый transcript и свежий Subagent, отдельным test-ом не проверена.

## 5. Session уходит из cache-ей целиком

Code: `src/main/usage/transcript-index/agents.ts:309-327` · key lines: 312, 315, 323

```ts
  /** What is kept of the Session whose Subagents are in `folder`, asked about now; before it, the old ones are let go. */
  private session(folder: string): SessionRecords {
    const now = this.now()
    if (now - this.lookedOverAt >= KEEP_ASKED_MS) {
      this.lookedOverAt = now
      for (const [key, session] of this.sessions) {
        if (key !== folder && now - session.askedAt >= KEEP_ASKED_MS && !writtenSince(session, now - HORIZON_MS)) this.sessions.delete(key)
      }
    }
    let session = this.sessions.get(folder)
    if (session === undefined) {
      session = { askedAt: now, threads: new Map(), agents: new Map(), journals: new Map(), metas: new Map(), listings: new Map(), answers: new Map(), tree: undefined, made: new Map() }
      this.sessions.set(folder, session)
    }
    session.askedAt = now
    return session
  }

  /** The answer of `key` made of `used`: the one kept while none of them changed, a new version otherwise. */
```

- Что делает: всё, что хранилось в восьми Map-ах, теперь лежит в одной записи на Session; не чаще раза в 15 минут записи просматриваются, и уходит та, о которой не спрашивали 15 минут и все файлы которой за горизонтом.
- Почему здесь: Ticket оставляет выбор способа за PR. Выбран горизонт по Session, а не LRU: число Session для LRU нигде не записано, а горизонт уже есть в индексе. Условие «не спрашивали» нужно, чтобы старая Session на экране не читалась заново при каждом вопросе.
- Без него: worker держит разборы каждой Session, о которой хоть раз спросили, до выхода из приложения.
- Требование: [Готово, когда, п. 3](../issues/08-сохранённый-индекс-transcript-ов-грузится-без-rangeerror-и-откладывается-при-ошибке.md#готово-когда)
- Риски и пробелы test-ов: закрытый Run отдельно не чистится — `AgentFiles` не знает о Run-ах; его Session уходят по тому же правилу, когда их файлы выйдут за горизонт. Просмотр идёт только при вопросе: без вопросов память не освобождается.

## 6. Что сознательно не меняли

- `client.ts` — файл Ticket-а 06.
- `KnownTrees` и `KnownAnswers` (копии ответов на стороне main) не чистятся: в Ticket-е названы только cache-и `AgentFiles`.
- `parsers.ts`: цикл вместо spread-а уже в `main`.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/transcript-index-store.test.ts` и `test/contract/subagents-update-per-file.test.ts` — exit 1 до правки, exit 0 после.
- Восемь mutant-ов (spread в каждом из двух мест, без `try`, всё вместе, без удаления, без горизонта, без «не спрашивали», без защиты текущей Session) — каждый exit 1.
- Ответ `gate fast` — в описании PR: к моменту коммита gate ещё ждал очереди.

## Проверить себя

### 1. Почему одна ошибка загрузки ломала и все следующие вопросы, а не только первый?
Ответ: `SavedIndex` помнит promise чтения; отклонённый promise отвечал тем же отказом каждому вопросу. Теперь ошибка `load` не выходит из `read()`.
Строки: `src/main/usage/transcript-index/store.ts:262-271`

### 2. Session 40 дней, и она открыта на экране. Уйдёт ли она из cache-ей?
Ответ: нет: о ней спрашивают чаще, чем раз в 15 минут, а Session текущего вопроса не удаляется и после долгого перерыва.
Строки: `src/main/usage/transcript-index/agents.ts:309-327`

### 3. Что получит main, если спросит о Session, которую уже удалили, с версией прежнего ответа?
Ответ: целое дерево с новой версией: прежнего ответа и его версии индекс больше не помнит, файлы читаются с начала.
Строки: `src/main/usage/transcript-index/agents.ts:309-327`

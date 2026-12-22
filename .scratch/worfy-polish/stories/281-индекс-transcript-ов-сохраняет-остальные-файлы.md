# Code story — worfy-polish 281: Ошибка записи одного файла индекса transcript-ов не отменяет запись остальных

Kind: pr · Epic: worfy-polish · Ticket: 281 · PR: - · Language: ru

## 1. Что было не так

`flush` сначала очищал список несохранённых файлов, потом писал их по одному. Ошибка на одном прерывала цикл: остальные не
записывались, и в списке их уже не было. После restart-а worfy читал эти transcript-ы заново.

- Требование: [Что происходит](../issues/281-индекс-transcript-ов-сохраняет-остальные-файлы.md#что-происходит)

## 2. Файл уходит из списка, только когда записан

Code: `src/main/usage/transcript-index/store.ts:172-185` · key lines: 174, 175, 178, 185

```ts
    for (const [path, { dir, name }] of [...this.unsaved]) {
      try {
        this.write(dir, name, horizon)
        this.unsaved.delete(path)
        this.refused.delete(path)
      } catch (error) {
        if (this.refused.has(path)) continue
        this.refused.add(path)
        if (failed.length === 0) why = `${name}: ${error instanceof Error ? error.message : String(error)}`
        failed.push(name)
      }
    }
    if (failed.length === 0) return
    this.warn(`worfy: ${failed.length === 1 ? 'a file of the transcript index was' : `${failed.length} files of the transcript index were`} not saved, the next save tries again: ${why}`)
```

- Что делает: пробует каждый файл отдельно; удачный убирает из списка, неудачный оставляет. О файлах, которые не записались впервые, пишет одну строку: сколько их и причина первого.
- Почему здесь: `flush` назван в Ticket-е. `refused` помнит, о каких файлах уже сказано, пока их не удалось сохранить.
- Без него: первая ошибка теряет список всех следующих файлов, а повтор писал бы в log ту же строку каждые несколько секунд.
- Требование: [Готово, когда](../issues/281-индекс-transcript-ов-сохраняет-остальные-файлы.md#готово-когда)
- Риски и пробелы test-ов: отдельного таймера на повтор нет: файл пишется при следующем изменении любого transcript-а или при выходе. Причины остальных файлов в log не попадают.

## 3. Недописанная копия убирается

Code: `src/main/usage/transcript-index/store.ts:203-215` · key lines: 206, 210, 214

```ts
    const temporary = `${target}.${process.pid}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify({ version: INDEX_VERSION, dir, name, parses } satisfies SavedFile))
      renameSync(temporary, target)
    } catch (error) {
      try {
        // On a full disk the half written files of a whole save would take the space that is left.
        removeFile(temporary)
      } catch {
        // Not there, or not to be removed now: a start removes it once it is old (removeOld).
      }
      throw error
    }
```

- Что делает: при ошибке записи или переименования удаляет временный файл и отдаёт ошибку дальше.
- Почему здесь: раньше после первой ошибки временный файл оставался один; теперь `flush` пробует все, и их могло бы стать столько же.
- Без него: на полном диске недописанные копии заняли бы остаток места до следующих start-ов.
- Требование: [Что происходит](../issues/281-индекс-transcript-ов-сохраняет-остальные-файлы.md#что-происходит)
- Риски и пробелы test-ов: полный диск не воспроизведён; ошибка в test-ах — папка на месте файла.

## 4. Test: каждый из трёх по очереди

Code: `test/contract/transcript-index-store.test.ts:366-387` · key lines: 370, 371, 378, 387

```ts
    const before = await texts()
    await grow('msg_one')
    next.index.flush()
    const after = await texts()
    for (const [index, text] of after.entries()) expect(text).not.toBe(before[index])
    expect(warnings).toEqual([expect.stringMatching(new RegExp(`not saved, the next save tries again: ${basename(grown[failing]!)}: `, 'u'))])
    expect((await readdir(files)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    // Again and again, with changes and without: no second line, and the others are saved still.
    next.index.flush()
    await grow('msg_two')
    next.index.flush()
    for (const [index, text] of (await texts()).entries()) expect(text).not.toBe(after[index])
    expect(warnings).toHaveLength(1)

    // Nothing changed since: the file is written because it was still unsaved.
    removeTestTree(target)
    next.index.flush()
    next.index.close()
    expect(warnings).toHaveLength(1)
    const restarted = saved(claude, folder)
    expect(await restarted.ask()).toEqual(await fromTheStart(claude))
    expect(restarted.reads).toEqual([])
```

- Что делает: два других файла записаны с новым содержанием, строка в log-е одна после трёх `flush`; потом место освобождается, и следующий `flush` пишет файл без новых изменений.
- Почему здесь: `Готово, когда` просит второй из трёх; test идёт для каждого места, чтобы не зависеть от порядка в списке.
- Без него: выход из цикла на первой ошибке никто бы не заметил.
- Требование: [Готово, когда](../issues/281-индекс-transcript-ов-сохраняет-остальные-файлы.md#готово-когда)
- Риски и пробелы test-ов: файл, занятый другой программой на Windows, не воспроизведён.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/contract/transcript-index-store.test.ts --repeats 9` — exit 0; на прежнем `store.ts` пять новых test-ов красные.
- Семь mutant-ов — каждый exit 1.
- 30 test-файлов модуля и его соседей — exit 1: красный один test настоящего наблюдения за папкой, он не дождался события за 30 с. Отдельно он на этом Mac то красный, то зелёный и с правкой, и без неё.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Место на диске кончилось и через минуту появилось. Когда файлы запишутся?
Ответ: при следующем `flush`: его вызывает новое изменение transcript-а или выход из worfy. Они всё это время в списке несохранённых.
Строки: `src/main/usage/transcript-index/store.ts:172-185`

### 2. Почему `flush` больше не бросает ошибку?
Ответ: каждую ошибку файла он ловит сам и пишет в log, поэтому обёртка `save` вокруг него убрана, таймер зовёт `flush`.
Строки: `src/main/usage/transcript-index/store.ts:172-185`

# Code story — worfy-polish 268: Индекс transcript-ов переживает файл, который нельзя удалить

Kind: pr · Epic: worfy-polish · Ticket: 268 · PR: - · Language: ru

## 1. Что было не так

Индекс transcript-ов читает сохранённые файлы один раз, до первого ответа, и помнит promise этого чтения. Файл, чей
transcript исчез или вышел за горизонт, удалялся без `try`. Когда система не давала его удалить, чтение отклонялось, и
тем же отказом отвечал каждый следующий вопрос до restart-а worfy.

- Требование: [Что происходит](../issues/268-устаревший-файл-индекса-transcript-ов-без-права-удаления.md#что-происходит)

## 2. Отказ удаления — строка в журнал, а не отказ индекса

Code: `src/main/usage/transcript-index/store.ts:309-317` · key lines: 311, 314, 315

```ts
  private remove(path: string): boolean {
    try {
      removeFile(path)
      return true
    } catch (error) {
      this.warn(`worfy: a file of the transcript index was not removed, the next start tries again: ${basename(path)}: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }
```

- Что делает: пробует удалить файл; отказ превращает в предупреждение с именем файла и причиной и отвечает `false`.
- Почему здесь: Ticket называет `store.ts` и просит строку в журнал вместо отказа всего чтения.
- Без него: один файл без права удаления отнимает ответы у всего индекса до конца работы приложения.
- Требование: [Что делаем](../issues/268-устаревший-файл-индекса-transcript-ов-без-права-удаления.md#что-делаем)
- Риски и пробелы test-ов: на Windows `removeFile` сам ждёт занятый файл до половины секунды; много занятых файлов замедлят первый ответ, это не измерено.

## 3. Оставшийся файл не становится данными

Code: `src/main/usage/transcript-index/store.ts:249-253` · key lines: 249, 251, 252

```ts
      if (stamp === null || fileId === null || stamp.mtimeMs < this.now() - HORIZON_MS) {
        // Gone, or out of every window the ledger reads: nothing to read on.
        this.remove(path)
        continue
      }
```

- Что делает: пропускает файл при любом исходе удаления; его разборы в cache не попадают.
- Почему здесь: это место названо в Ticket-е. Следующий start проходит то же условие и пробует удалить снова, отдельного списка неудач нет.
- Без него: разбор transcript-а, вышедшего за горизонт, вернулся бы в индекс.
- Требование: [Что делаем](../issues/268-устаревший-файл-индекса-transcript-ов-без-права-удаления.md#что-делаем)
- Риски и пробелы test-ов: повтор идёт только при следующем start-е: в одном запуске сохранённые файлы читаются один раз.

## 4. Битый файл, который нельзя ни отложить, ни удалить

Code: `src/main/usage/transcript-index/store.ts:329-333` · key lines: 330

```ts
    } catch {
      if (!this.remove(path)) return
    }
    this.warn(`worfy: a file of the transcript index was set aside (${why}): ${basename(path)}`)
  }
```

- Что делает: если файл не ушёл в `set-aside/` и не удалился, говорит только об этом, без ложного «was set aside».
- Почему здесь: тот же незащищённый вызов на том же пути чтения; отдельно в Ticket-е он не назван.
- Без него: битый файл в такой папке отклонял бы чтение индекса так же, как устаревший.
- Требование: [Что делаем](../issues/268-устаревший-файл-индекса-transcript-ов-без-права-удаления.md#что-делаем)
- Риски и пробелы test-ов: отложить не даёт файл на месте папки `set-aside`; настоящий запрет переименования не проверен.

## 5. Два start-а с файлом, который не удаляется

Code: `test/contract/transcript-index-store.test.ts:259-278` · key lines: 259, 265, 267, 269, 277

```ts
    held.add(stale)
    // Two starts with the file held: it stays, and neither takes it for a transcript's state.
    for (let start = 0; start < 2; start++) {
      const warnings: string[] = []
      const next = saved(claude, folder, warnings)
      const answer = await next.ask()
      expect(answer).toEqual(expected)
      expect(await next.ask()).toEqual(answer)
      expect(next.index.index.sessions.entry(join(claude, 'projects', '-work-acme-shop'), `${S1}.jsonl`)).toBeUndefined()
      // The other files were loaded: none of their transcripts is read.
      expect(next.reads).toEqual([])
      expect(warnings).toEqual([expect.stringMatching(/was not removed, the next start tries again: .*EACCES/u)])
      expect(await readdir(join(folder, 'files'))).toContain(basename(stale))
      next.index.close()
    }
    held.clear()
    const warnings: string[] = []
    expect(await saved(claude, folder, warnings).ask()).toEqual(expected)
    expect(warnings).toEqual([])
    expect(await readdir(join(folder, 'files'))).not.toContain(basename(stale))
```

- Что делает: дважды запускает индекс с запретом удаления, требует верный ответ, ни одного чтения остальных transcript-ов и предупреждение; потом снимает запрет, и файл уходит.
- Почему здесь: п. 1 «Готово, когда»; test-ы индекса названы в «Где в коде».
- Без него: возврат незащищённого удаления никто бы не заметил.
- Требование: [Готово, когда](../issues/268-устаревший-файл-индекса-transcript-ов-без-права-удаления.md#готово-когда)
- Риски и пробелы test-ов: отказ подставлен вместо `removeFile`, а не через права: так он одинаков на Windows и под root. Настоящий EACCES не проверен.

## 6. Что сознательно не меняли

- `flush` (сохранение индекса): отказ удаления или записи там прерывает сохранение остальных файлов. Чтения индекса это не касается: по таймеру отказ ловит `save`, при следующем start-е несохранённое читается из transcript-ов.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/transcript-index-store.test.ts --repeats 9` — exit 0.
- Пять mutant-ов (удаление без защиты в обоих местах, чтение файла после неудачного удаления, без предупреждения, ложное «was set aside») — каждый exit 1.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему один неудаляемый файл ломал все вопросы, а не только первый?
Ответ: индекс помнит promise чтения, и отклонённый promise отвечал отказом каждому. Теперь ошибка удаления не выходит из `remove`.
Строки: `src/main/usage/transcript-index/store.ts:309-317`

### 2. Файл остался на диске. Почему следующий start не примет его за верные данные?
Ответ: он снова проверяет сам transcript: исчез или за горизонтом — файл пропускается, удалился он или нет.
Строки: `src/main/usage/transcript-index/store.ts:249-253`

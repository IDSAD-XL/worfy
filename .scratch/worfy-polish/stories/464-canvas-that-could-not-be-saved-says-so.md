# Code story — worfy-polish 464: Canvas, который не записался на диск, говорит об этом и записывается сам

Kind: pr · Epic: worfy-polish · Ticket: 464 · PR: - · Language: ru

## 1. Что было не так

Операция на Canvas считается принятой до того, как `layout.json` записан. Если запись не прошла, причина уходила только в console, а новая попытка была лишь вместе со следующей правкой. Человек видел свой текст на месте, закрывал worfy и терял его. Удаление Project-а из списка в таком состоянии выбрасывало правки молча, а выход пробовал записать один раз.

- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)

## 2. Отказ записи назван один раз, повтор поставлен

Code: `src/main/layout/store.ts:605-625` · key lines: 611, 618, 619

```ts
  private save(projectId: string, wait?: (ms: number) => void): string | null {
    const entry = this.entries.get(projectId)
    if (!entry) return null
    LayoutStore.stopTimers(entry)
    if (!entry.dirty) return null
    try {
      const waits = wait !== undefined || entry.failure === null
      this.write(this.file(projectId), entry.layout, waits ? (from, to) => moveWhenFree(from, to, { wait: wait ?? this.sleep }) : undefined)
      this.saved(projectId, entry)
      return null
    } catch (error) {
      console.error(`[layout] could not save the Layout of ${projectId}`, error)
      const reason = saveFailure(error)
      entry.retry.failed()
      if (entry.failure !== reason) {
        entry.failure = reason
        this.tell({ projectId, state: 'failed', reason })
      }
      return reason
    }
  }
```

- Что делает: пишет Layout, если есть незаписанное. При отказе ставит повтор и говорит о нём слушателям, но только когда причина новая. Возвращает причину тому, кто просил записать.
- Почему здесь: ticket называет `flush` в `store.ts` и просит один toast на Project, а не на каждую правку. Поле `failure` хранит последнюю причину, по нему и видно, новая ли она.
- Без него: toast появлялся бы на каждую правку или не появлялся вовсе.
- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на Windows первая запись, встретившая занятый файл, держит main до полсекунды, чтобы короткая блокировка не давала ложный toast. На настоящей Windows это не проверено, test подставляет платформу и rename.

## 3. Пауза растёт, правка её не сдвигает

Code: `src/main/layout/save-retry.ts:19-25` · key lines: 20, 22

```ts
  failed(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      this.pause = Math.min(this.pause * 2, SAVE_RETRY_MAX_MS)
      this.again()
    }, this.pause)
  }
```

- Что делает: ставит одну следующую попытку. После каждой своей попытки пауза удваивается, до 10 минут.
- Почему здесь: ticket просит растущую паузу, как у конца run-а в Schedules, и повтор камер, если он выходит общим кодом. Отдельный класс берут и `store.ts`, и `viewports.ts`.
- Без него: место на диске появилось, человек ничего не трогает, а Layout остаётся в памяти.
- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после долгого отказа Canvas может ждать до 10 минут, если его не трогать; правка и выход пробуют записать сразу.

## 4. Причина словами, без пути

Code: `src/main/layout/save-retry.ts:36-54` · key lines: 39, 51

```ts
export function saveFailure(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code
  switch (code) {
    case 'ENOSPC':
      return 'the disk is full'
    case 'EDQUOT':
      return 'the disk quota is used up'
    case 'EROFS':
      return 'the disk is read-only'
    // Windows answers these for a file another program holds open, too.
    case 'EACCES':
    case 'EPERM':
      return 'worfy may not write its file, or another program holds it open'
    case 'EBUSY':
      return 'another program holds its file open'
    default:
      return typeof code === 'string' ? `the system answered ${code}` : 'worfy could not write its file'
  }
}
```

- Что делает: переводит код ошибки в слова. Код незнакомый — называет код, кода нет — общая фраза.
- Почему здесь: ticket требует причину без пути. Текст ошибки Node называет файл, поэтому он остаётся в log.
- Без него: в toast и в отказ для Linked machine попал бы путь домашней папки.
- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: EPERM и EACCES на Windows значат и «нет прав», и «файл занят»; фраза называет оба случая.

## 5. Событие уходит только окнам этой Machine

Code: `src/shared/ipc/layout.ts:85-91` · key lines: 91

```ts
export const layoutSavingSchema = z.discriminatedUnion('state', [
  layoutUnsavedSchema.extend({ state: z.literal('failed') }),
  z.object({ state: z.literal('saved'), projectId, name: z.string() }),
  z.object({ state: z.literal('dropped'), projectId }),
])
export type LayoutSavingEvent = z.output<typeof layoutSavingSchema>
export const layoutSaving = eventChannel('layout.saving', layoutSavingSchema, 'local')
```

- Что делает: описывает три исхода: не записано, записано, Project ушёл из списка. Метка `local` закрывает событие для Linked machine.
- Почему здесь: ticket просит, чтобы окно Linked machine не получало чужой toast. Связь передаёт только события с меткой `project` и `link`.
- Без него: человек за другим компьютером видел бы ошибку диска, с которой ничего не может сделать.
- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: человек, который правит Canvas с Linked machine, об отказе диска не узнаёт. Так решено в ticket-е.

## 6. Toast один на Project

Code: `src/renderer/canvas/not-saved-toast.ts:17-23` · key lines: 19, 22

```ts
function show(saving: LayoutSavingEvent): void {
  const key = keyOf(saving.projectId)
  if (saving.state === 'dropped') return dismissToast(key)
  const toast = { key, testId: CANVAS_NOT_SAVED_TEST_ID }
  if (saving.state === 'saved') showToast({ ...toast, kind: 'success', text: `The Canvas of ${saving.name} is saved.` })
  else showToast({ ...toast, kind: 'error', text: `The Canvas of ${saving.name} could not be saved: ${saving.reason}. worfy tries again by itself; until then, closing worfy loses the last changes.` })
}
```

- Что делает: по одному ключу на Project показывает ошибку, заменяет её на «is saved» или убирает.
- Почему здесь: ticket просит toast с именем Project-а и причиной, который уходит или говорит, что Canvas сохранён. Он виден, какой бы Project ни был открыт: имя в тексте.
- Без него: отказ записи остался бы в console.
- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вид toast-а на экране не проверен, приложение не запускалось.

## 7. Удаление отказывает, пока Canvas не записан

Code: `src/main/ipc/projects.ts:576-582` · key lines: 577, 578

```ts
  defineHandler(projectsRemove, async ({ id, loseCanvas }, { event }) => {
    const unsaved = layoutStore().flush(id)
    if (unsaved !== null && loseCanvas !== true) throw new Error(`${CANVAS_NOT_SAVED}${unsaved}. The Project stays in the list.`)
    removeFromList(id, { keepActive: isRemoteCall(event) })
    layoutStore().forget(id)
    return visibleTo(event, await store.states())
  }),
```

- Что делает: пишет Canvas и, если не вышло, отказывает с причиной. С `loseCanvas` удаляет всё равно.
- Почему здесь: ticket требует, чтобы Project остался в списке, пока Layout не записан. Согласие на потерю добавлено по брифу: при диске, который остаётся полным, у человека должен быть выход.
- Без него: `forget` выбрасывал правки, и вернувшийся Project открывался со старым Canvas.
- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Linked machine со старым worfy `loseCanvas` не знает и удаляет по-старому. Если не пишется и `projects.json`, удалить нельзя и с согласием: `removeFromList` называет причину без пути.

## 8. «Remove project…» спрашивает до того, как что-то закрыто

Code: `src/main/projects/remove.ts:330-334` · key lines: 331, 333

```ts
  const canvasRefusal = (): RemoveProjectResult | null => {
    const unsaved = deps.projects.saveCanvas(id)
    if (unsaved === null || loseCanvas) return null
    return { status: 'refused', reason: `${CANVAS_NOT_SAVED}${unsaved}. Nothing was removed.`, workflowFolder: null, canvasNotSaved: true }
  }
```

- Что делает: даёт отказ с отметкой `canvasNotSaved`, по которой окно предлагает «Remove and lose the changes». Вызывается трижды: до закрытия Session, перед script-ом Harness и перед уходом из списка.
- Почему здесь: здесь удаляется ещё и Profile. Отказ после script-а оставил бы Project без Profile-а, поэтому запись проверяется раньше.
- Без него: Profile исчезал бы, а правки Canvas терялись молча.
- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правка, сделанная за время работы script-а и не записанная, всё же оставляет Project в списке без Profile-а. Отказ это говорит.

## 9. Выход ждёт, но не дольше секунды

Code: `src/main/layout/store.ts:650-659` · key lines: 653, 654

```ts
  private writeAll(limit: number): number {
    let left = limit
    const wait = (ms: number): void => {
      const now = Math.min(ms, left)
      left -= now
      if (now > 0) this.sleep(now)
    }
    for (const projectId of this.entries.keys()) this.save(projectId, wait)
    return left
  }
```

- Что делает: пробует записать каждый Project и ждёт занятый файл, пока общий запас ожидания не кончился. Дальше пробует без ожидания. `flushAll` передаёт сюда остаток из store и кладёт обратно то, что осталось: Terminal-ы, связь и Integrations задерживают выход, и `will-quit` приходит несколько раз.
- Почему здесь: ticket просит ждать, как запись с `saveFirst`, и чтобы выход и Update не висели.
- Без него: antivirus, который держит файл мгновение, стоил бы последних правок, а несколько занятых файлов без предела складывали бы ожидание.
- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: длина в одну секунду выбрана здесь, в ticket-е числа нет.

## 10. Что сознательно не меняли

Удаление Demo project: его папка данных удаляется вместе с Canvas, спрашивать не о чем. Текст отказа Restore из Trash остался прежним. Выход для камер не ждёт занятый файл: теряется только положение вида.

- Требование: [Что происходит и что делаем](../issues/464-canvas-that-could-not-be-saved-says-so.md#что-происходит-и-что-делаем)

## 11. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9` по 7 изменённым test-файлам: exit 0. На коде до исправления 12 новых test-ов Layout красные.
- 151 test-файл затронутых модулей: exit 0. `pnpm typecheck` и eslint изменённых файлов: exit 0.
- 20 mutant-ов красные. Один сначала выжил (повтор после ухода Project-а из списка), test дополнен.
- После review: 6 test-файлов с `--repeats 9` exit 0, ещё 12 mutant-ов красные, среди них все выжившие у reviewer-а.
- Не проверено: приложение на экране, e2e, настоящий полный диск, Windows.

- Требование: [Готово, когда](../issues/464-canvas-that-could-not-be-saved-says-so.md#готово-когда)

## Проверить себя

### 1. Почему правка во время отказа не сдвигает следующий повтор?
Ответ: попытка уже стоит, и `??=` её оставляет. Иначе частые правки отодвигали бы повтор или доводили паузу до 10 минут.
Строки: `src/main/layout/save-retry.ts:20`

### 2. Почему «Remove project…» проверяет запись ещё раз после закрытия Session?
Ответ: Session могли изменить Canvas, пока закрывались; следом script удаляет Profile, и отказать потом уже поздно.
Строки: `src/main/projects/remove.ts:365`

### 3. Что будет, если окно открылось, когда запись уже не проходит?
Ответ: события оно не слышало, поэтому спрашивает `layout.unsaved`; Project, о котором main успел сказать после подписки, ответом не перезаписывается.
Строки: `src/renderer/canvas/not-saved-toast.ts:42`

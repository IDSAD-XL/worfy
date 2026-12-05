# Code story — worfy-prompt-privacy 05: Настройки Masking Project-а: уровень, категории, режим, свой список слов

Kind: pr · Epic: worfy-prompt-privacy · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Движок Masking (Ticket 01) умеет уровни, категории и режимы, но Project-у негде их выбрать, а `Session.send`
(Ticket 03) и поле ввода (Ticket 06) неоткуда их прочитать. Свой список слов Project-а тоже негде править. По
решению владельца Masking выключен по умолчанию, пока Epic не закончен; по решению советника 6 список слов лежит не в
настройках, а в хранилище Masking.

- Требование: [Что строить](../issues/05-настройки-masking-project-а.md#что-строить)

## 2. Схема Masking и умолчание «выключен»

Code: `src/shared/projects/action-templates.ts:290-312` · key lines: 290, 291, 302, 305, 306

```ts
export const projectMaskingSchema = z.object({
  level: z.enum(LEVELS),
  categories: z.partialRecord(z.enum(CATEGORIES), z.boolean()).optional(),
  mode: z.enum(['mask', 'detect'] as const satisfies readonly MaskingMode[]),
})
export type ProjectMasking = z.output<typeof projectMaskingSchema>

/**
 * Masking of a Project whose settings have no `masking` field: off. A new Project and one connected before the field
 * both read so; the field is written only once the person changes Masking in Project settings, so the last Ticket of
 * the Epic (09) can turn «Secrets» on for every Project that has not chosen.
 */
export const DEFAULT_MASKING: ProjectMasking = { level: 'off', mode: 'mask' }

/** The Masking of `settings`: the saved one, or DEFAULT_MASKING when none is saved. */
export function projectMasking(settings: { masking?: ProjectMasking }): ProjectMasking {
  return settings.masking ?? DEFAULT_MASKING
}

/** The own word list as it is kept: each word trimmed, empty ones and repeats left out, in the order given. */
export function ownWordList(words: readonly string[]): string[] {
  return [...new Set(words.map((word) => word.trim()).filter((word) => word !== ''))]
}
```

- Что делает: уровень и категории берутся из `LEVELS` и `CATEGORIES` Ticket-а 01; поле `masking` необязательно, и
  его отсутствие читается как `off` в режиме Mask. В схеме нет ключа для списка слов, поэтому zod выбрасывает его при
  разборе, и в файл он не попадает.
- Почему здесь: Ticket называет `src/shared/projects/action-templates.ts` как место схемы и умолчаний настроек
  Project-а. Почему умолчание не пишется в файл — решение этого Ticket-а, записано в «Итог».
- Без него: умолчание, записанное в каждый новый файл, не отличить от выбора человека, и Ticket 09 не смог бы
  включить «Secrets» только тем, кто не выбирал.
- Требование: [Готово, когда](../issues/05-настройки-masking-project-а.md#готово-когда)
- Риски и пробелы test-ов: значение `masking`, которое эта версия не знает, читается как «не выбрано»
  (`savedProjectSettingsSchema`); test есть, но только для незнакомого уровня.

## 3. Save без Masking не выключает его

Code: `src/main/projects/settings.ts:72-74` · key lines: 74

```ts
  const prInbox = askedInbox ?? read().prInbox
  // Masking absent keeps the saved one (worfy-prompt-privacy ticket 05): a save that does not know it turns nothing off.
  const masking = others.masking ?? read().masking
```

- Что делает: настройки без `masking` (сборка до поля, Linked machine, Save без изменений Masking) оставляют
  сохранённое значение.
- Почему здесь: так же устроены `prInbox` и `humanReview` в той же функции; Ticket называет файл местом чтения и
  записи настроек.
- Без него: любая запись других настроек стирает выбранный уровень, и Masking молча выключается.
- Требование: [Готово, когда](../issues/05-настройки-masking-project-а.md#готово-когда)
- Риски и пробелы test-ов: мутант «без `?? read().masking`» красный в `test/contract/masking-settings.test.ts`.

## 4. Список слов — только каналами `local`

Code: `src/shared/ipc/projects.ts:183-194` · key lines: 184, 191, 194

```ts
/** A Project's own word list for Masking, in plain text (worfy-prompt-privacy ticket 05). */
const ownWordsSchema = z.object({ words: z.array(z.string().max(200)).max(1000) })

/**
 * The own word list of a Project — clients, companies, projects, internal hosts — as Masking hides them
 * (worfy-prompt-privacy ticket 05). Kept in the Masking store, a 0600 file, never in settings.json (advisor's decision
 * 6). `local`: the list in plain text is seen in Project settings on this Machine only, never by a Linked machine.
 */
export const projectsMaskingWordsGet = invokeChannel('projects.masking.words.get', projectId, ownWordsSchema, 'local')

/** Saves the own word list: each word trimmed, empty ones and repeats left out. Answers the list as saved. `local`, as the read. */
export const projectsMaskingWordsSet = invokeChannel('projects.masking.words.set', z.object({ id: z.string().min(1), ...ownWordsSchema.shape }), ownWordsSchema, 'local')
```

- Что делает: два отдельных канала для списка слов в открытом виде, оба с меткой `local`: Linked machine их не
  вызывает.
- Почему здесь: Ticket называет `src/shared/ipc/projects.ts` местом каналов настроек Project-а и требует метку `local`
  у канала, который отдаёт список.
- Без него: список шёл бы вместе с `projects.settings.get` (`project`, `read`) и был бы виден Linked machine.
- Требование: [Что строить](../issues/05-настройки-masking-project-а.md#что-строить)
- Риски и пробелы test-ов: пределы 1000 слов по 200 символов — выбор этого Ticket-а, отдельным test-ом не проверены.

## 5. Хранилище подключается снаружи

Code: `src/main/ipc/projects.ts:81-95` · key lines: 81, 88, 93

```ts
let wordStore: ProjectWordStore | undefined

/**
 * Wires the store of the Projects' own word lists: the Masking store of worfy-prompt-privacy ticket 04
 * (src/main/masking/store.ts). Until a start wires one, projects.masking.words.* refuse, and nothing is written
 * anywhere else: the list is never kept in settings.json.
 */
export function useProjectWordStore(words: ProjectWordStore): void {
  wordStore = words
}

function projectWords(): ProjectWordStore {
  if (wordStore === undefined) throw new Error('the own word list is not available: the Masking store is not wired in this build')
  return wordStore
}
```

- Что делает: обработчики берут хранилище, которое подключил старт main; без него оба канала отказывают.
- Почему здесь: первый раунд писался до merge `MaskingStore` Ticket-а 04 (PR #2629). `ProjectWordStore` — его `words`
  и `setWords`. Файла `src/main/ipc/projects.ts` в «Где в коде» нет; обработчики каналов Project-а живут в нём.
- Без него: пришлось бы держать список в другом месте до Ticket-а 04, то есть нарушить решение советника 6.
- Требование: [Что строить](../issues/05-настройки-masking-project-а.md#что-строить)
- Риски и пробелы test-ов: без подключённого хранилища каналы отказывают; test есть в
  `test/contract/masking-settings.test.ts`.

## 6. Старт main подключает хранилище Ticket-а 04

Code: `src/main/index.ts:211-215` · key lines: 214, 215

```ts
      // The own word lists of Masking (worfy-prompt-privacy tickets 04, 05): the 0600 file of the Masking store, read on
      // first use, so this does no I/O and is not a step that can fail the start. Before the handlers, so
      // projects.masking.words.* never answer that the store is missing.
      useProjectWordStore(appMaskingStore())
      await inStep('registerIpc', () => registerIpc(ipcMain, { isTrustedSender: isAppUrl }))
```

- Что делает: перед регистрацией обработчиков отдаёт им единственный `MaskingStore` приложения (`appMaskingStore()`)
  над `masking/store.json` папки данных worfy; `Session.send` (Ticket 03) возьмёт тот же экземпляр.
- Почему здесь: здесь старт main регистрирует обработчики (`registerIpc`); строку в `src/main/index.ts` попросил
  оркестратор после merge #2629. Файла в «Где в коде» нет.
- Без него: каналы `projects.masking.words.*` отказывают, и список слов нельзя сохранить.
- Требование: [Что строить](../issues/05-настройки-masking-project-а.md#что-строить)
- Риски и пробелы test-ов: `test/contract/main-ipc-wiring.test.ts` проверяет, что хранилище подключено один раз и
  до первого обработчика, что это `appMaskingStore()`, и пишет через него список: файл `masking/store.json` временной
  папки данных с правами 0600 (кроме win32) читается новым экземпляром. Мутанты «строки нет», «строка после
  `registerIpc`», «хранилище в памяти», «файл вне папки данных» и «новый экземпляр на каждый вызов» — красные.

## 7. Окно шлёт только изменения, список — отдельно

Code: `src/renderer/shell/ProjectSettings.tsx:236-250` · key lines: 238, 247, 249

```ts
      ...(inbox === loadedInbox ? {} : { prInbox: inbox }),
      // Only a change, as the switch above: Masking never chosen stays absent, and reads as off.
      ...(sameMasking(masking, loadedMasking) ? {} : { masking }),
    }
    const result = await call('projects.settings.set', { id: project.id, settings })
    if (!result.ok) {
      setSaving(false)
      setFailure(result.error)
      return
    }
    // The own word list goes on its own `local` channel to the Masking store, never with the settings.
    const wordsSaved = wordsEdited ? await invoke('projects.masking.words.set', { id: project.id, words }) : undefined
    setSaving(false)
    if (wordsSaved !== undefined && !wordsSaved.ok) setFailure(wordsSaved.error)
    else onClose()
```

- Что делает: Save шлёт `masking`, только если его изменили в окне; список слов — после настроек, своим каналом.
  Отказ сохранить список оставляет окно открытым с причиной.
- Почему здесь: Ticket называет `src/renderer/shell/ProjectSettings.tsx` окном настроек Project-а.
- Без него: первый Save любой настройки записал бы `off` в файл, и Ticket 09 принял бы его за выбор человека.
- Требование: [Готово, когда](../issues/05-настройки-masking-project-а.md#готово-когда)
- Риски и пробелы test-ов: мутант «всегда слать `masking`» красный в `test/unit/project-settings-masking.test.tsx`.
  Если настройки сохранились, а список нет, настройки остаются сохранёнными.

## 8. Что сознательно не меняли

- `src/main/masking/store.ts` и всё остальное из PR Ticket-а 04 и Ticket-а 02 — не тронуто.
- Русская страница `docs/features/ru/projects.md` не правилась: по `rules.md` в PR правится только английская.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts test/unit/project-settings-masking.test.tsx`
  до кода — exit 1, 16 красных; после — exit 0.
- Все unit и contract test-ы модулей, которые правились (83 файла, 2796 test-ов) — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `check-personal`, `check-feature-docs`, `evidence-check`) — exit 0.
- Мутанты, все красные: сохранённый Masking теряется при Save без него; канал чтения списка `project` вместо `local`;
  переключение категории хранится и при значении уровня; умолчание `secrets`; список без `ownWordList`; окно всегда
  шлёт `masking`. После раунда 1 ревью добавлены test-ы и красные мутанты: любая строка как категория
  (`z.record(z.string(), …)`); ползунок оставляет переключения; Detect only не выключается; список без пределов.

## Проверить себя

1. Почему окно не шлёт `masking`, если человек его не менял, хотя прислать `off` было бы проще?
   - Ответ: поле без выбора человека должно остаться пустым, чтобы Ticket 09 мог включить «Secrets» всем, кто не
     выбирал; записанный `off` выглядел бы как выбор.
   - Строки: `src/renderer/shell/ProjectSettings.tsx:237-238`
2. Что видит Linked machine вместо списка слов и почему?
   - Ответ: ничего из списка: оба канала `local`, а окно на Linked machine их не вызывает и пишет, что список правится на
     Machine Project-а.
   - Строки: `src/shared/ipc/projects.ts:191-194`
3. Что будет, если отправить список слов внутри `projects.settings.set`?
   - Ответ: в схеме настроек такого ключа нет, zod его выбрасывает, и в `settings.json` он не попадает.
   - Строки: `src/shared/projects/action-templates.ts:290-293`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 4 of worfy-prompt-privacy 05 (the automatic last one), head 06d2f6211, one lens (correctness with test coverage), only the delta 2ea1d6cca..06d2f6211 on the round-3 item.
>
> Checked and right:
> - One MaskingStore per app: `appMaskingStore()` (src/main/masking/store.ts:58) over masking/store.json, used at src/main/index.ts:214; ticket 03 takes the same instance, no second store on the file.
> - test/contract/main-ipc-wiring.test.ts starts main over a temporary WORFY_DATA_DIR, writes words through the wired store and checks the file `maskingFile(dir)`, its mode 0600 (not on win32), a new instance reading the same words, and that the wired instance is appMaskingStore(). The round-3 mutants are red now: in-memory secrets (A), file outside the data folder (B); also «a new instance per call» (C).
> - The data folder is resolved on the first call, not at import (right, since setBuildKind runs at index.ts:85 after the imports); no instance is cached across test files (vitest isolates files; only the wiring test uses the getter).
>
> Low (not blocking): mutant D (folder resolved at import) stays green — the test sets WORFY_DATA_DIR before importing index.ts; importing the store, then changing WORFY_DATA_DIR, then checking the file would pin it.
>
> Ran (reviewer): vitest on five masking/wiring files: exit 0, 49 passed; pnpm typecheck exit 0; 4 mutants: 3 red, 1 green (low). Implementer: 10 unit+contract files exit 0 (118 passed), typecheck 0, lint 0, story-check 0, evidence-check 0.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 10658

Code: `src/main/masking/store.ts:58-58` · key lines: 58

```ts
export function appMaskingStore(): MaskingStore {
```

Code: `src/main/index.ts:214-214` · key lines: 214

```ts
      useProjectWordStore(appMaskingStore())
```

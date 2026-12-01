# Code story — worfy-perf 13: ADR о budget-е main thread и термины в глоссарии

Kind: pr · Epic: worfy-perf · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Budget main thread был в spec и в test-е Ticket-а 01, но не как правило worfy: Ticket другого Epic-а мог снова читать
файлы на каждый опрос и узнал бы об этом только из красного budget test-а. В `CONTEXT.md` не было слов heavy-user
fixture, budget main thread и блок main thread. Кроме того, spec и пункт «Ratchet» Ticket-а 01 называли запас шума
20 % или 20 ms, а влитый код держит 50 % или 25 ms.

- Требование: [Что происходит](../issues/13-adr-budget-main-thread-и-термины.md#что-происходит)

## 2. Запас ratchet-а в ADR — как влит, а не как задуман

Code: `docs/adr/0116-main-thread-budget.md:53-55` · key lines: 54, 55

```md
   чинит, измеренные максимум и p99 и скорость машины замера (`speedMs`). Для такого сценария test красный, только если
   число выросло выше сохранённого больше чем на запас шума: **50 % или 25 ms — что больше** (`NOISE_MARGIN`). Предел —
   (сохранённое + запас) × множитель скорости машины к `speedMs` файла, в пределах от 1 до 2. Число, упавшее больше чем
```

- Что делает: записывает правило ratchet-а теми числами, что в `NOISE_MARGIN` и `speedScale` файла
  `test/contract/perf/budget.ts`: запас 50 % или 25 ms, множитель скорости от 1 до 2.
- Почему здесь: Ticket требует, чтобы числа ADR совпадали с «Итог» Ticket-ов 01 и 03, а не со spec, если замер их
  поменял; бриф велит описать правило «как влито».
- Без него: ADR повторял бы 20 % / 20 ms из spec, и следующий Ticket, который правит budget по ADR, сделал бы CI
  красным на медленном runner-е без регрессии.
- Требование: [Что строить, пункт 3](../issues/13-adr-budget-main-thread-и-термины.md#что-строить)
- Риски и пробелы test-ов: совпадение чисел ADR с кодом проверено глазами по `budget.ts`, test-а на это нет.

## 3. Почему запас изменён — одна запись с run-ом и причиной

Code: `docs/adr/0116-main-thread-budget.md:102-104` · key lines: 102, 103, 104

```md
**Изменение запаса ratchet-а.** Spec и Ticket 01 сначала называли запас 20 % или 20 ms. Orchestrator принял 50 % или
25 ms 2026-12-01 после CI run 46706889574: на runner-е в 1,5 раза медленнее эталона (скорость 22,3 ms против 14,5 ms)
20 % / 20 ms давал красный без регрессии. Данные двух run-ов Linux CI: наибольшее превышение «измерено / (сохранено ×
```

- Что делает: называет, кто и когда принял новый запас, по какому CI run-у и почему.
- Почему здесь: бриф требует записать решение Orchestrator-а 2026-12-01 после CI run 46706889574 и причину одной
  строкой.
- Без него: расхождение spec и кода выглядело бы ошибкой, и review вернул бы старые 20 %.
- Требование: [Что строить, пункт 1](../issues/13-adr-budget-main-thread-и-термины.md#что-строить)
- Риски и пробелы test-ов: not recorded.

## 4. Spec говорит то же, что код

Code: `.scratch/worfy-perf/spec.md:165-168` · key lines: 165, 166, 167

```md
  такого сценария test красный, только если число выросло выше сохранённого больше чем на запас шума (50 % или
  25 ms — что больше; было 20 % или 20 ms). Запас изменил Orchestrator 2026-12-01 после CI run 46706889574: на
  runner-е в 1,5 раза медленнее эталона 20 % / 20 ms давал красный без регрессии
  ([ADR-0116](../../docs/adr/0116-main-thread-budget.md)). Если число упало, test печатает сообщение; упало ниже
```

- Что делает: меняет запас в абзаце «Ratchet известных нарушений» spec-а и оставляет старое число рядом, со ссылкой
  на ADR. Тот же текст — в пункте «Ratchet» раздела «Готово, когда» Ticket-а 01.
- Почему здесь: бриф называет этот абзац и пункт Ticket-а 01; «Итог» Ticket-а 01 записал, что их текст не правился.
- Без него: Ticket-ы Wave 2, которые снижают свои файлы `test/perf/known/`, читали бы в spec неверный запас.
- Требование: [Что строить, пункт 3](../issues/13-adr-budget-main-thread-и-термины.md#что-строить)
- Риски и пробелы test-ов: evidence-строки пункта Ticket-а 01 остались под изменённым текстом; `evidence-check
  --changed` это проверяет.

## 5. Термин Main-thread block — раздел «App»

Code: `CONTEXT.md:396-398` · key lines: 397, 398

```md
**Main-thread block**:
Время, когда main process worfy занят одной задачей и не отвечает ни на что другое: на столько опаздывает таймер, который должен был сработать. Блок длиннее 200 ms worfy записывает в свой log на этой Machine вместе с именем задачи, которая держала main process (вызов из окна, таймер, реакция на изменение файла; задача без имени — `unknown`). Settings → Diagnostics показывает число таких блоков по дням за 14 дней и три частые метки дня ([ADR-0116](docs/adr/0116-main-thread-budget.md)).
_Avoid_: фриз, лаг, зависание, hang (hang — это отчёт о зависшем процессе)
```

- Что делает: даёт имя тому, что считает Settings → Diagnostics, и отделяет его от отчёта о зависшем процессе.
  Словами, без путей, команд и имён API: подробности — в ADR-0116.
- Почему здесь: Ticket кладёт Main-thread block в раздел «App», Heavy-user fixture и Main-thread budget — в «Tests».
- Без него: в Ticket-ах и коде блок называли бы по-разному («фриз», «hang»), а hang уже занят отчётами
  `hang-<время>-<pid>.txt` (`docs/features/storage-and-diagnostics.md`).
- Требование: [Что строить, пункт 2](../issues/13-adr-budget-main-thread-и-термины.md#что-строить)
- Риски и пробелы test-ов: not recorded.

## 6. Log watchdog-а — в списке собственных файлов worfy

Code: `docs/adr/0005-worfy-own-state-inventory.md:169-173` · key lines: 171, 173

```md
- 2026-12-01 — `worfy-perf` Ticket 03 (PR #2490), [ADR-0116](0116-main-thread-budget.md): одно место состояния в
  `WORFY_DATA_DIR`.
  - `<WORFY_DATA_DIR>/diagnostics/main-thread.log` — log блоков main thread длиннее 200 ms (`diagnosticsDir()` в
    `src/main/storage/paths.ts`, пишет `src/main/perf/watchdog.ts`): строка `<ISO-время> <ms> <метка задачи>` на блок.
    Ротация на 1 MiB в `main-thread.log.1`…`.3`, всего не больше 4 MiB. Читает его Settings → Diagnostics (число блоков
```

- Что делает: дописывает датированный раздел в `## Amendments` ADR-0005: log блоков, его путь, формат строки и
  ротацию.
- Почему здесь: ADR-0005 — опись всего, что worfy пишет на Machine; Ticket 03 добавил файл, а опись его не называла.
  Trail Ticket-а 13 называет ADR-0005, Orchestrator велел дописать Amendment в этом PR; правило проекта меняет принятый
  ADR только датированным Amendment.
- Без него: опись собственного состояния worfy была бы неполной, и проверка «worfy пишет только в свою папку» не
  знала бы об этом файле.
- Требование: [Где в коде](../issues/13-adr-budget-main-thread-и-термины.md#где-в-коде)
- Риски и пробелы test-ов: путь и ротация сверены с `src/main/perf/watchdog.ts` глазами; test-а на совпадение описи
  с кодом нет.

## 7. Что сознательно не меняли

Код budget test-а, fixture и `test/perf/known/` не тронуты: бриф Wave 2 их запрещает. Порог кадра 16 ms записан как
правило, а решение «что проверяет CI» для кадра оставлено замеру Ticket-а 02 и будущему разделу `## Amendments`.

## 8. Как проверено

`pnpm lint`, `pnpm typecheck` и gate fast — коды выхода в «Итог» Ticket-а 13. Числа ADR сверены с
`test/contract/perf/budget.ts`, `src/main/perf/watchdog.ts` и «Итог» Ticket-ов 01 и 03.

## Проверить себя

1. Почему ADR пишет запас 50 % или 25 ms, хотя spec, принятый владельцем, говорил 20 % или 20 ms?
   - Ответ: на runner-е в 1,5 раза медленнее эталона (CI run 46706889574) старый запас давал красный без регрессии;
     Orchestrator принял новый запас 2026-12-01.
   - Строки: `docs/adr/0116-main-thread-budget.md:102-104`
2. Чем предел для сценария с файлом `test/perf/known/` отличается от сохранённого в нём числа?
   - Ответ: к числу прибавлен запас (50 % или 25 ms, что больше), и сумма умножена на множитель скорости машины от 1
     до 2.
   - Строки: `docs/adr/0116-main-thread-budget.md:53-55`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 (narrow) at 234f2157c. Lens: claims against the code. All four round-1 items are fixed, and no fix states anything false.
>
> Holds: ADR-0116 item 7 (`:69-81`) now says the worker answers only projectTranscripts, workTrackTranscripts, otherProjects and ledger* (matches `src/main/usage/transcript-index/protocol.ts:13-20`); Subagent trees, Binding signals and live Run tails are still read on main (`src/main/usage/service.ts:234,441`), with no shared scheduler yet; tickets 04, 05 and 09 are named as the planned work. Ticket 02's frame e2e is in the future tense (`:20-21`). The speed probes match the test: one at the start (`main-thread-budget.test.ts:340`) plus one before and after each run (`:375-385`), 3 — or 5/7 with reruns. CONTEXT.md entries carry no repository paths, commands or API names; the watchdog facts match `src/main/perf/watchdog.ts:2,42`. Story line ranges match the head.
>
> Ran (exit codes): story-check 0 (5 fragments), evidence-check --changed 0.

Code: `src/main/usage/transcript-index/protocol.ts:13-20` · key lines: 13

```ts
export interface IndexQuestions {
  projectTranscripts: { args: [input: ProjectTranscriptsInput, platform: NodeJS.Platform]; answer: ClaudePart }
  /** The Claude Code part for Work track: its facts, Sessions and gaps, with no responses (`usage` empty). */
  workTrackTranscripts: { args: [input: ProjectTranscriptsInput, platform: NodeJS.Platform]; answer: ClaudePart }
  otherProjects: { args: [input: OtherProjectsInput, platform: NodeJS.Platform]; answer: OtherProjectsAnswer }
  ledgerSessions: { args: [question: LedgerQuestion]; answer: string[] }
  ledgerView: { args: [question: LedgerQuestion]; answer: LedgerView }
  ledgerCache: { args: [question: LedgerCacheQuestion]; answer: LedgerCacheView }
```

Code: `src/main/usage/service.ts:234-234` · key lines: 234

```ts
  private readonly tails = new Map<string, { lines: TailLines; busy: Promise<unknown> }>()
```

Code: `src/main/perf/watchdog.ts:2-2` · key lines: 2

```ts
// becomes one line of a local log in worfy's data folder (ADR 0005) — its time, the label of the task that held the
```

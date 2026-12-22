# Code story — worfy-polish 277: Два плавающих test-а: меню Modes и e2e обзора Epic-а

Kind: pr · Epic: worfy-polish · Ticket: 277 · PR: - · Language: ru

## 1. Что было не так

Test меню Modes краснел примерно в одной серии из трёх, e2e обзора Epic-а — дважды подряд в run-е 50950222616. В обоих
случаях код worfy верен: test-ы путали то, что было до их шага, с самим шагом.

- Требование: [Что происходит](../issues/277-два-плавающих-test-а-меню-modes-и-epic-overview.md#что-происходит)

## 2. Нажатие вне меню после нажатия внутри

Code: `test/unit/modes-menu.test.tsx:496-502` · key lines: 498, 500, 502

```tsx
    // Base UI takes every event up to its next zero timer for a part of the press inside (useDismiss,
    // `insideReactTree`). A person's next press always comes after that timer; under load this one came before.
    await settle()
    await act(async () => {
      fireEvent.pointerDown(document.body)
    })
    expect(menu()).toBeNull()
```

- Что делает: перед нажатием вне меню пропускает нулевой timer, которым Base UI заканчивает нажатие внутри.
- Почему здесь: по журналу красным был этот шаг, а не второе нажатие на кнопку, как написано в Ticket-е.
- Без него: под нагрузкой Base UI считает второе нажатие частью первого и не закрывает меню; без паузы — красный 4 run-а из 4.
- Требование: [Готово, когда](../issues/277-два-плавающих-test-а-меню-modes-и-epic-overview.md#готово-когда)
- Риски и пробелы test-ов: test полагается на то, что два нулевых timer-а срабатывают по порядку.

## 3. Блок старта — не блок открытия

Code: `test/e2e/epic-overview.spec.ts:200-205` · key lines: 203, 205

```ts
    // A block only the watchdog's histogram saw is dated by the tick that found it, up to a tick after it happened
    // (test/unit/main-watchdog.test.ts), so one of the app's start would count as one of the opening. The start is
    // not measured here: its ticks go by before the measure starts.
    await window.waitForTimeout(WATCHDOG_TICK_MS * 2)
    await app.evaluate(watchCpuInMain, CPU_SAMPLE_MS)
    const startedAt = Date.now()
```

- Что делает: ждёт два tick-а watchdog-а и только потом отмечает начало измерения.
- Почему здесь: watchdog датирует блок, который видел только по histogram-е, своим tick-ом. В первой попытке он назвал время, когда окно отвечало на команды.
- Без него: блок старта приложения считается блоком открытия обзора.
- Требование: [Готово, когда](../issues/277-два-плавающих-test-а-меню-modes-и-epic-overview.md#готово-когда)
- Риски и пробелы test-ов: сам e2e локально не запускался; блок, случившийся через две секунды после старта, по-прежнему будет засчитан.

## 4. Датировка watchdog-а под test-ом

Code: `test/unit/main-watchdog.test.ts:147-158` · key lines: 154, 155, 157

```ts
  it('dates a delay only the histogram saw by the tick, up to a tick after it happened; a tick before a moment keeps it before that moment', () => {
    watch({ histogram: histogram(214) })
    // The delay was over by 550 ms, a measure started at 560 ms, the tick comes at 1000 ms.
    const measured = BASE + 560
    cpu = 214
    now = 1000
    dog!.tick()
    expect(written).toEqual([{ at: BASE + 786, label: 'unknown', ms: 214 }])
    expect(written[0]!.at).toBeGreaterThan(measured)
    // A measure that starts after that tick does not count it.
    expect(written.filter((each) => each.at >= BASE + 1010)).toEqual([])
  })
```

- Что делает: показывает, что законченный блок получает время позже начала измерения, а после tick-а — уже нет.
- Почему здесь: на этом свойстве стоит ожидание в e2e, а локально e2e не запускается.
- Без него: смена датировки оставила бы ожидание без причины, и этого никто бы не заметил.
- Требование: [Готово, когда](../issues/277-два-плавающих-test-а-меню-modes-и-epic-overview.md#готово-когда)
- Риски и пробелы test-ов: часы и histogram подставные.

## 5. Длинный кадр называет загрузку машины

Code: `test/e2e/epic-overview.spec.ts:233-235` · key lines: 234

```ts
    const slow = taken.slow.map((each) => ({ part: 'epic-overview-tickets', ...each }))
    for (const line of slowFrameLines(slow, { events: [], longFrames: null, mainBlocks: blocks, cpu })) console.info(line)
    expect(blocks, "main's thread held over 200 ms while the overview opened and scrolled").toEqual([])
```

- Что делает: для кадра от 100 мс печатает, сколько ядра брали процессы приложения и насколько занята машина.
- Почему здесь: в retry окно стояло 515,7 мс на шаге, который первая попытка прошла без кадра длиннее 37,3 мс; чего ждал поток, журнал не говорил.
- Без него: следующий такой случай опять остался бы без причины.
- Требование: [Готово, когда](../issues/277-два-плавающих-test-а-меню-modes-и-epic-overview.md#готово-когда)
- Риски и пробелы test-ов: строка только описывает; сам длинный кадр на runner-е не исправлен.

## 6. Что сознательно не меняли

- Потолок 200 мс, retry и пределы времени — прежние. Quarantine не введён.
- Код меню: у человека второе нажатие всегда приходит позже нулевого timer-а.

## 7. Как проверено

- Test меню: 40 run-ов по 10 повторов, 5–6 одновременно, — все exit 0; до правки 3 из 8 красные.
- Mutant-ы «второе нажатие не закрывает меню», «нажатие вне меню не закрывает», «блок датирован раньше» — красные.
- gate fast и e2e локально не запускались: их делает CI.

## Проверить себя

### 1. Почему ожидание двух tick-ов не прячет настоящий блок при открытии обзора?
Ответ: оно стоит до начала измерения; всё, что случится после `startedAt`, по-прежнему попадает в проверку.
Строки: `test/e2e/epic-overview.spec.ts:200-205`

### 2. Откуда видно, что блок первой попытки датирован неверно?
Ответ: такой блок получает время tick-а минус длина, до секунды позже настоящего; окно в это время отвечало на команды.
Строки: `test/unit/main-watchdog.test.ts:147-158`

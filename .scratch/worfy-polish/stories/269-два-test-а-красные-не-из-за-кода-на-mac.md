# Code story — worfy-polish 269: Два test-а краснеют на Mac не из-за кода: окружение Orchestrator-а и предел времени под нагрузкой

Kind: pr · Epic: worfy-polish · Ticket: 269 · PR: - · Language: ru

## 1. Что было не так

Шесть test-файлов краснели на загруженном Mac или внутри gate, который запустил Orchestrator, хотя код был верный.
Причины разные: унаследованная переменная окружения, часы вместо меры роста, неполное ожидание и лишняя работа.

- Требование: [Что происходит](../issues/269-два-test-а-красные-не-из-за-кода-на-mac.md#что-происходит)

## 2. Окружение без меток чужой Session

Code: `test/session-variables.ts:19-21` · key lines: 20

```ts
export function withoutSessionVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !SESSION_VARIABLES.has(name.toUpperCase())))
}
```

- Что делает: возвращает копию окружения без переменных, которыми worfy метит процессы своих Session-ов.
- Почему здесь: тикет просит общий помощник; им пользуются `status-by-app-env` и `codex-parity`.
- Без него: gate из Orchestrator-а передаёт `WORFY_STATUS_BY_APP=1` fake Codex-у, и test обычной Session красный.
- Требование: [Что делаем](../issues/269-два-test-а-красные-не-из-за-кода-на-mac.md#что-делаем)
- Риски и пробелы test-ов: список имён написан вручную: новую переменную worfy нужно добавить сюда.

## 3. Рост вместо миллисекунд

Code: `test/contract/masking-engine.test.ts:787-796` · key lines: 792, 795

```ts
  ])('masks a text of a million characters of %s in linear time', (_name, unit) => {
    const text = (length: number): string => unit.repeat(Math.ceil(length / unit.length))
    const [whole, part] = [text(1_000_000), text(1_000_000 / PARTS)]
    const mask = (each: string) => maskText(each, { level: 'allPersonal' }, new PlaceholderTable())
    // The parts first: they warm the code up, at their own cost.
    const parts = cpuTime(() => {
      for (let i = 0; i < PARTS; i++) mask(part)
    })
    expect(cpuTime(() => mask(whole)) / parts).toBeLessThan(LINEAR_AT_MOST)
  })
```

- Что делает: сравнивает процессорное время одного текста в миллион знаков и того же объёма шестнадцатью частями.
- Почему здесь: тикет просит проверять линейный рост. Части вместо N и 2N разводят линейный и квадратичный разбор на 1 и 16, а не на 2 и 4.
- Без него: предел в миллисекундах меряет ожидание процессора: 1667 мс при пределе 1500 на верном коде.
- Требование: [Что делаем](../issues/269-два-test-а-красные-не-из-за-кода-на-mac.md#что-делаем)
- Риски и пробелы test-ов: разбор, который стал линейно медленнее во много раз, этот test не заметит. На Windows процессорное время меряется шагом около 16 мс; там его проверяет только CI.

## 4. Ждать картинку, а не только chip

Code: `test/unit/message-input-attach.test.tsx:243-252` · key lines: 249, 250

```ts
  async function attach(files: File[]) {
    await act(async () => {
      input.current?.drop(files)
    })
    // The field makes a picture's URL in an effect: until the effect has run, the chip shows an icon.
    await vi.waitFor(() => {
      expect(chips()).toHaveLength(files.length)
      expect(thumbnails().filter((each) => each.querySelector('img') === null)).toEqual([])
    })
  }
```

- Что делает: ждёт chip на каждый файл и `<img>` в каждом chip-е изображения.
- Почему здесь: поле делает blob URL в эффекте, позже chip-а; компонент проверен, и chip без картинки у пользователя не остаётся.
- Без него: проверка URL иногда идёт раньше эффекта: `expected [] to deeply equal [...]`.
- Требование: [Что делаем](../issues/269-два-test-а-красные-не-из-за-кода-на-mac.md#что-делаем)
- Риски и пробелы test-ов: такое же место есть в `test/unit/session-node-drop.test.tsx`, его тикет не называет, и оно не менялось.

## 5. Копия Harness как в сборке

Code: `test/contract/harness-dependency-cleanup.test.ts:183-192` · key lines: 190

```ts
function makeBundle(version: string, dependencies: string[] = []): string {
  const source = join(REPO, 'harness')
  const target = join(sb.root, `bundle-${version}-${dependencies.length}`)
  cpSync(source, target, {
    recursive: true,
    filter: (path) => {
      const inside = relative(source, path)
      return !path.endsWith(`${sep}.DS_Store`) && !HARNESS_NOT_BUNDLED.some((dir) => inside === dir || inside.startsWith(`${dir}${sep}`))
    },
  })
```

- Что делает: копирует `harness/` без test-ов и evals, по списку самой сборки.
- Почему здесь: test готовит сборку, а сборка evals не несёт; три четверти копируемых файлов были лишними.
- Без него: один test копирует около тысячи файлов до шести раз и под нагрузкой доходит до 45 с.
- Требование: [Что делаем](../issues/269-два-test-а-красные-не-из-за-кода-на-mac.md#что-делаем)
- Риски и пробелы test-ов: `harness-install.test.ts` и `harness-codex-install.test.ts` копируют evals по-прежнему.

## 6. Один вызов записи на файл Subagent-а

Code: `test/contract/perf/heavy-user.ts:144-147` · key lines: 145

```ts
  const whole = text.join('')
  writeFileSync(path, whole)
  return Buffer.byteLength(whole)
}
```

- Что делает: собирает транскрипт в памяти и пишет его целиком.
- Почему здесь: профиль показал, что запись по одной строке — самая большая часть времени fixture.
- Без него: около 70 000 вызовов записи; под нагрузкой test не укладывался в 15 с.
- Требование: [Что делаем](../issues/269-два-test-а-красные-не-из-за-кода-на-mac.md#что-делаем)
- Риски и пробелы test-ов: содержимое сверено по sha256 до и после для seed 1. Остаётся ожидание диска на 4307 файлах: при `--repeats 9` одна попытка из десяти вышла за 15 с.

## 7. Что сознательно не меняли

Пределы времени, `src/` и `test/contract/harness-evals.test.ts`: его задержка в `beforeAll` не повторилась, замеры — в «Итог» тикета.

## 8. Как проверено

- Десять прогонов подряд четырёх файлов с `WORFY_STATUS_BY_APP=1 WORFY_SESSION_KIND=product` — exit 0 каждый, load average от 45 до 57.
- Семь mutant-ов (переменная у каждой Session на Claude и на Codex, помощник без имени, квадратичный поиск кавычки, три с картинками) — exit 1 каждый.

## Проверить себя

1. Почему test разбора сравнивает один текст с шестнадцатью частями того же объёма, а не с пределом в миллисекундах?
   - Ответ: объём работы линейного разбора в обоих случаях одинаков, поэтому отношение около 1 на любой машине; квадратичный даёт около 16.
   - Строки: `test/contract/masking-engine.test.ts:792-795`
2. Почему ожидания одних chip-ов не хватало?
   - Ответ: chip появляется со значком, а URL картинки поле делает позже, в эффекте; проверка URL могла прийти раньше.
   - Строки: `test/unit/message-input-attach.test.tsx:247-251`

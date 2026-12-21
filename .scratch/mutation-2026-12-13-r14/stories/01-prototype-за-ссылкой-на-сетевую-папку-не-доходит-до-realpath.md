# Code story — mutation-2026-12-13-r14 01: prototype за ссылкой на сетевую папку не доходит до `realpath`

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

`resolvePrototypeFile` находит файл prototype в папке темы Product Session. На Windows `realpath` ссылки (symlink) на
`\\host\share\…` заставляет систему обратиться к этому host-у и отдать ему учётные данные пользователя — ещё до того,
как путь отвергнут. Поэтому ссылки на пути читаются раньше `realpath`. Mutation testing нашёл выживший mutant S26-M2:
строка с этой проверкой удалена, и ни один test этого не видит. У функции не было опции, через которую test увидел бы
вызов `realpath`, а test-ы Card с настоящими ссылками идут только на Windows.

- Требование: [Что происходит](../issues/01-prototype-за-ссылкой-на-сетевую-папку-не-доходит-до-realpath.md#что-происходит)

## 2. `realpath` можно подменить

Code: `src/main/results/prototype-pages.ts:184-191` · key lines: 185, 189, 190, 191

```ts
  const paths = options.paths ?? nativePath
  const real = options.real ?? realpath
  if (!isPrototypeName(file)) return null
  try {
    const candidate = paths.join(topicDir, file)
    if (await leadsToRemote(candidate, [topicDir], { paths, links: options.links })) return null
    const realTopic = await real(topicDir)
    const target = await real(candidate)
```

- Что делает: берёт `realpath` из новой опции `PrototypeFileOptions.real` (`:169`), а без неё — настоящий
  `realpath` из `node:fs/promises`, как раньше. Проверка `leadsToRemote` (строка 189) по-прежнему стоит до обоих вызовов.
- Почему здесь: Ticket называет этот файл и просит опцию по образцу `CardFileOptions.real`
  (`src/main/cards/protocol.ts`, `options.real ?? realpath`).
- Без него: test не может увидеть, дошёл ли путь до `realpath`, и удалённая проверка ссылок проходит незамеченной.
- Требование: [Что делаем](../issues/01-prototype-за-ссылкой-на-сетевую-папку-не-доходит-до-realpath.md#что-делаем)
- Риски и пробелы test-ов: `createPrototypeHandler` передаёт свои options в `resolvePrototypeFile` как есть, так что
  `real` теперь можно задать и handler-у; в production её никто не задаёт.

## 3. Test на модели диска Windows

Code: `test/contract/prototype-scheme.test.ts:83-97` · key lines: 85, 89, 90, 91, 92, 96

```ts
    const disk = windowsDisk({
      'C:\\topic': FOLDER,
      'C:\\topic\\remote.html': linkTo('\\\\worfy-no-such-host\\share\\x.html'),
      'C:\\topic\\plain.html': FILE,
    })
    const real = vi.fn(async (path: string) => path)
    expect(await resolvePrototypeFile('C:\\topic', 'remote.html', { paths: win32, links: disk.links, real })).toBeNull()
    expect(real).not.toHaveBeenCalled()
    expect(disk.contacts).toEqual([])
    expect(disk.calls).toContain('readlink C:\\topic\\remote.html')

    // The same call for a plain file of the topic gets past the links to realpath of the folder and of the file.
    await resolvePrototypeFile('C:\\topic', 'plain.html', { paths: win32, links: disk.links, real })
    expect(real.mock.calls).toEqual([['C:\\topic'], ['C:\\topic\\plain.html']])
    expect(disk.contacts).toEqual([])
```

- Что делает: в модели диска Windows (`test/unit/windows-disk.ts`) под `path.win32` prototype `remote.html` — ссылка на
  сетевую папку. Test требует `null`, ни одного вызова `real`, пустой `disk.contacts` и прочитанную ссылку. Для сравнения
  обычный `plain.html` доходит до `real` для папки и для файла: test не проверяет пустоту там, где вызовов не было бы и так.
- Почему здесь: Ticket просит новый блок в этом файле рядом с блоком «the prototype scheme serves only the .html files…»
  и эту модель диска; test идёт на любой машине.
- Без него: mutant S26-M2 выживает.
- Требование: [Готово, когда](../issues/01-prototype-за-ссылкой-на-сетевую-папку-не-доходит-до-realpath.md#готово-когда)
- Риски и пробелы test-ов: модель не знает коротких имён 8.3 и сетевых дисков, подключённых под букву (сказано в
  шапке `test/unit/windows-disk.ts`); настоящий Windows этот test не трогает.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/contract/prototype-scheme.test.ts test/contract/prototype-viewer.test.ts`
  — exit 0, 54 passed.
- Mutant S26-M2 (удалена строка `leadsToRemote`): `node scripts/vitest-electron.mjs test/contract/prototype-scheme.test.ts`
  — exit 1, `real` вызван 2 раза.
- Mutant «`leadsToRemote` без `links: options.links`» — exit 1; mutant «`const real = realpath`» — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем в test-е второй вызов с `plain.html`, если Ticket про ссылку на сетевую папку?
   Ответ: без него mutant, который не берёт опцию `real`, выживает: `real` не вызван ни разу, и проверка «не вызван» для
   ссылки зелёная сама собой.
   Строки: `src/main/results/prototype-pages.ts:185`, `test/contract/prototype-scheme.test.ts:95-96`
2. Почему с mutant-ом S26-M2 ответ функции для ссылки всё равно мог бы быть `null`, а test всё же красный?
   Ответ: на Windows путь отвергается позже, на сравнении папок (файл ссылки лежит не в папке темы), но `real` уже вызван для ссылки — на Windows это и есть обращение
   к чужому host-у; test проверяет вызов, а не только ответ.
   Строки: `src/main/results/prototype-pages.ts:189-192`, `test/contract/prototype-scheme.test.ts:89-90`

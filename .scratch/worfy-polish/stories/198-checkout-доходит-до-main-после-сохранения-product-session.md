# Code story — worfy-polish 198: После сохранения Product Session основной checkout доходит до main без ручной работы

Kind: pr · Epic: worfy-polish · Ticket: 198 · PR: - · Language: ru

## 1. Что было не так

Сигнал сохранения слал все файлы `docs/product`, которые отличаются от HEAD checkout-а, а HEAD отставал от main. Из 33
названных файлов от main отличались 5; старая копия могла откатить правку в main. После merge git отказывался переводить
checkout на main: файлы уже лежали там неотслеживаемыми или изменёнными, даже равные main.

- Требование: [Что происходит](../issues/198-checkout-доходит-до-main-после-сохранения-product-session.md#что-происходит)

## 2. Каждый файл против main

Code: `src/main/product/save-signal.ts:185-199` · key lines: 187, 188, 189, 195

```ts
async function againstMain(git: Git, main: MainRef, changed: readonly ChangedFile[]): Promise<Pick<Compared, 'files' | 'older'>> {
  const paths = changed.map((file) => file.path)
  const [inMain, here] = await Promise.all([mainHashes(git, main), workHashes(git, main.top, paths)])
  const different = paths.filter((path) => (inMain.get(path) ?? null) !== here.get(path))
  const past = await pastHashes(git, main, different.filter((path) => Boolean(here.get(path))))
  const files: ChangedFile[] = []
  const older: ChangedFile[] = []
  for (const path of different) {
    const hash = here.get(path) ?? null
    const change = hash === null ? 'deleted' : inMain.has(path) ? 'modified' : 'new'
    const into = hash !== null && past.get(path)?.has(hash) === true ? older : files
    into.push({ path, change })
  }
  return { files, older }
}
```

- Что делает: сравнивает hash git рабочей копии с hash-ем файла в main. Равные выпадают; равные прежней версии main идут
  в `older`; остальные — файлы для сохранения, со словом о том, что они такое относительно main.
- Почему здесь: Ticket называет этот файл и сравнение по содержимому с `origin/main`. Hash-ом самого git — чтобы CRLF при
  `core.autocrlf` не делал отличающимся всё.
- Без него: просьба называет файлы, равные main, и старые копии, которые откатят main.
- Требование: [Что строить](../issues/198-checkout-доходит-до-main-после-сохранения-product-session.md#что-строить)
- Риски и пробелы test-ов: намеренный возврат к прежней версии неотличим от старой копии. История читается по первому
  родителю; на огромном репозитории `git log` может упереться в timeout runner-а, тогда список как раньше.

## 3. Main неизвестен — список как раньше

Code: `src/main/product/save-signal.ts:331-347` · key lines: 337, 338, 339, 341, 345

```ts
  private async compare(root: string, layout: SaveLayout, changed: ChangedFile[]): Promise<Compared> {
    const asGiven = { files: changed, older: [], main: null }
    if (changed.length === 0) return { ...asGiven, reason: null }
    const { git } = this.deps
    try {
      // The folder whose place in the repository is asked for is the product folder, not the Tickets.
      const place: SourceLayout = { mode: 'full', ticketsRoot: join(root, ...PRODUCT_FULL_DIR), finish: layout.finish ?? null, mainBranch: layout.mainBranch ?? null }
      const source = await resolveSource(root, place, { git: (cwd, args) => git(['-C', cwd, ...args]), details: false })
      if (source.kind === 'ref') return { ...(await againstMain(git, source, changed)), main: source, reason: null }
      // local-green on main or on a Ticket's branch: main is worked on in this very folder, and git status is the answer.
      if (source.reason === null && layout.finish === 'local-green') return { ...asGiven, reason: null }
      return { ...asGiven, reason: source.reason === null ? `${PRODUCT_PATH} is outside the repository of the Project` : 'the main branch does not resolve' }
    } catch (error) {
      const [line] = (error instanceof Error ? error.message : String(error)).split(/\r?\n/)
      return { ...asGiven, reason: line!.replace(/\.$/, '') }
    }
  }
```

- Что делает: берёт main-ветку тем же правилом, что список Ticket-ов (ADR-0107), и сравнивает с ней. Не вышло — все файлы
  от `git status` и причина.
- Почему здесь: Ticket называет этот файл; правило выбора main-ветки записано в ADR-0107, второго не заводится.
- Без него: Project без `origin` или упавший git терял бы сохранение целиком.
- Требование: [Что строить](../issues/198-checkout-доходит-до-main-после-сохранения-product-session.md#что-строить)
- Риски и пробелы test-ов: main — та, что принёс последний fetch. Случай `docs/product` вне репозитория test-ом не
  закреплён.

## 4. Команды, которые переводят checkout

Code: `src/main/product/save-signal.ts:218-236` · key lines: 224, 228, 232, 234

```ts
export function checkoutSteps(main: MainRef): string[] {
  const ref = shellWord(shortRef(main))
  return [
    "After the merge, bring the checkout in the Project's folder to main, so that Sessions there read what was saved. In Bash, in that folder:",
    '',
    '    git fetch origin',
    `    { git diff -z --name-only --no-renames --relative HEAD -- ${PRODUCT_PATH}; git ls-files -z --others -- ${PRODUCT_PATH}; } | xargs -0 git --literal-pathspecs reset -q ${ref} -- ${PRODUCT_PATH}/.worfy-no-such-file`,
    '',
    'Then, on a detached HEAD:',
    '',
    `    git checkout --detach ${ref}`,
    '',
    `Or, on the branch ${main.fetchBranch ?? shortRef(main)}:`,
    '',
    `    git merge --ff-only ${ref}`,
    '',
    "On any other branch leave the checkout there. These commands change no file that was edited under docs/product: the second one sets index entries only, and later edits stay as uncommitted changes. If git refuses, the files it names hold someone's edits: force, stash, remove and overwrite nothing, and tell the owner which files they are.",
  ]
}
```

- Что делает: даёт Orchestrator-у команды. `git reset` с путями меняет только записи index-а файлов `docs/product`,
  которые отличаются от HEAD, на записи main; файл с такой записью git при переходе не трогает. Имя в конце команды не
  даёт пустому списку стать `reset`-ом всего checkout-а.
- Почему здесь: место перехода Ticket оставил исполнителю; сам worfy в репозиторий Project-а не пишет (ADR-0005), поэтому
  это текст просьбы.
- Без него: checkout снова стоит на старом commit-е, а ручной переход удаляет или перекладывает файлы.
- Требование: [Что строить](../issues/198-checkout-доходит-до-main-после-сохранения-product-session.md#что-строить)
- Риски и пробелы test-ов: нужен Bash с `xargs`; на Windows это Git Bash. Файл, которого не было в HEAD, сохранённый и
  удалённый до перехода, вернётся вместе с main.

## 5. Что сознательно не меняли

Main process ничего не пишет в репозиторий и не делает fetch. Правила Product Session и Orchestrator-а в `harness/` не
тронуты. Локальному main-у (`local-green`) команды не даются.

## 6. Как проверено

`node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts` — exit 0 (до правки 17 из 27 красные);
test-ы модуля — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0; 11 мутантов красные. Gate fast — exit 2: один чужой test,
`test/contract/harness-evals-outcome.test.ts:1033`, под нагрузкой; не повторялся.

## Проверить себя

1. Почему равная main копия мешает `git checkout`, а после второй команды уже нет?
   - Ответ: git отказывается писать файл, который неотслеживаем или изменён относительно index-а; когда запись index-а уже
     такая, как в main, писать нечего, и git файл не трогает.
   - Строки: `src/main/product/save-signal.ts:210-216`
2. Что случится, если main-ветка не разрешается?
   - Ответ: просьба назовёт все файлы от `git status` и причину, сравнения и команд не будет.
   - Строки: `src/main/product/save-signal.ts:342-345`
3. Почему файл, которого в main уже нет, может попасть в «older»?
   - Ответ: его hash есть в истории main; сохранить его значило бы вернуть то, что main удалил.
   - Строки: `src/main/product/save-signal.ts:189-195`

# Code story — worfy-polish 198: После сохранения Product Session основной checkout доходит до main без ручной работы

Kind: pr · Epic: worfy-polish · Ticket: 198 · PR: - · Language: ru

## 1. Что было не так

Сигнал сохранения слал все файлы `docs/product`, которые отличаются от HEAD checkout-а, а HEAD отставал от main. Из 33
названных файлов от main отличались 5; старая копия могла откатить правку в main. После merge git отказывался переводить
checkout на main: файлы уже лежали там неотслеживаемыми или изменёнными, даже равные main.

- Требование: [Что происходит](../issues/198-checkout-доходит-до-main-после-сохранения-product-session.md#что-происходит)

## 2. Каждый файл против main

Code: `src/main/product/save-signal.ts:196-210` · key lines: 198, 199, 200, 206

```ts
async function againstMain(git: Git, root: string, main: MainBranch, changed: readonly ChangedFile[]): Promise<Pick<Compared, 'files' | 'older'>> {
  const paths = changed.map((file) => file.path)
  const [inMain, here] = await Promise.all([mainHashes(git, root, main), workHashes(git, root, paths)])
  const different = paths.filter((path) => (inMain.get(path) ?? null) !== here.get(path))
  const past = await pastHashes(git, root, main, different.filter((path) => Boolean(here.get(path))))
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

## 3. Какая ветка — main

Code: `src/main/product/save-signal.ts:360-367` · key lines: 361, 362, 366

```ts
    try {
      const main = layout.finish === 'local-green' ? await this.localMain(root, layout) : await this.originMain(root, layout)
      if (main === null) return { ...asGiven, reason: 'the main branch does not resolve' }
      return { ...(await againstMain(git, root, main, changed)), main, reason: null }
    } catch (error) {
      const [line] = (error instanceof Error ? error.message : String(error)).split(/\r?\n/)
      return { ...asGiven, reason: line!.replace(/\.$/, '') }
    }
```

- Что делает: берёт main-ветку `origin` тем же правилом, что список Ticket-ов (ADR-0107), а при локальном merge —
  локальную main-ветку, на какой бы ветке ни стояла папка. Не вышло — все файлы от `git status` и причина.
- Почему здесь: Ticket называет этот файл; правило выбора main-ветки записано в ADR-0107, второго не заводится.
- Без него: Project без `origin` или упавший git терял бы сохранение целиком.
- Требование: [Что строить](../issues/198-checkout-доходит-до-main-после-сохранения-product-session.md#что-строить)
- Риски и пробелы test-ов: main — та, что принёс последний fetch.

## 4. Скрипт, который переводит checkout

Code: `src/main/product/save-signal.ts:244-255` · key lines: 247, 248, 250, 251, 252, 253, 254

```ts
    ...[
      'not_moved() { echo "Not moved: $1"; return 1; }',
      '{ git fetch -q origin || not_moved "git fetch failed"; } &&',
      `{ ! git symbolic-ref -q HEAD >/dev/null || git symbolic-ref -q HEAD | grep -qxF ${shellWord(`refs/heads/${branch}`)} || not_moved "HEAD is on another branch"; } &&`,
      `( for name in ${OPERATIONS.join(' ')}; do [ ! -e "$(git rev-parse --git-path $name)" ] || { not_moved "$name is there, an operation is in progress"; exit 1; }; done ) &&`,
      '{ [ -z "$(git diff-files --name-only --diff-filter=U)" ] || not_moved "a file is unmerged"; } &&',
      '{ git diff-index --cached --quiet HEAD -- || not_moved "there are staged changes"; } &&',
      `{ git merge-base --is-ancestor HEAD ${ref} || not_moved "HEAD has commits that ${shortRef(main).replaceAll(/["$`\\!]/g, '_')} has not"; } &&`,
      `{ { printf '%s\\0' ${list}; git diff -z --name-only --no-renames --relative HEAD -- ${PRODUCT_PATH}; git ls-files -z --others -- ${PRODUCT_PATH}; } |`,
      `  xargs -0 git --literal-pathspecs reset -q ${ref} -- &&`,
      `  git merge -q --ff-only --no-squash --no-autostash --no-overwrite-ignore ${ref} || { git reset -q -- ${PRODUCT_PATH}; not_moved "git refused"; }; }`,
    ].map((line) => `    ${line}`),
```

- Что делает: сперва проверки; первая непройденная останавливает всё до записи. Затем `git reset` с путями ставит записи
  index-а файлов `docs/product`, которые отличаются от HEAD, и названных в сообщении на записи main; файл с такой записью
  merge не трогает. Git отказал — index возвращается: до `reset` ничего не было staged, терять нечего.
- Почему здесь: место перехода Ticket оставил исполнителю; сам worfy в репозиторий Project-а не пишет (ADR-0005), поэтому
  это текст просьбы. Проверки — от review раунда 1: без них команды теряли правки владельца с кодом 0.
- Без него: checkout стоит на старом commit-е, а ручной переход удаляет или перекладывает файлы.
- Требование: [Что строить](../issues/198-checkout-доходит-до-main-после-сохранения-product-session.md#что-строить)
- Риски и пробелы test-ов: нужен Bash с `xargs`; на Windows это Git Bash, там скрипт не запускался. Файл, который назвало
  только прежнее сообщение, удалённый или возвращённый к HEAD, получит версию main.

## 5. Что сознательно не меняли

Main process ничего не пишет в репозиторий и не делает fetch. Правила Product Session и Orchestrator-а в `harness/` не
тронуты. Локальному main-у (`local-green`) команды не даются.

## 6. Как проверено

`node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts` — exit 0, 52 test (до правок красные 17 из 27
и 24 из 50); test-ы модуля и `node-sessions` — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0; мутанты красные: 11 и 14.
Gate fast первого раунда — exit 2: один чужой test, `test/contract/harness-evals-outcome.test.ts:1033`, под нагрузкой; не
повторялся. После доработки gate не запускался.

## Проверить себя

1. Почему равная main копия мешает merge-у, а после `reset` уже нет?
   - Ответ: git отказывается писать файл, который неотслеживаем или изменён относительно index-а; когда запись index-а уже
     такая, как в main, писать нечего, и git файл не трогает.
   - Строки: `src/main/product/save-signal.ts:227-232`
2. Почему перед `reset` проверяется, что ничего не staged?
   - Ответ: `reset` заменил бы staged содержимое, а возврат index-а после отказа ставит записи HEAD, а не то, что было.
   - Строки: `src/main/product/save-signal.ts:234-236`
3. Зачем в списке названные пути, если есть `git diff HEAD`?
   - Ответ: файл, возвращённый после сохранения к версии HEAD, от HEAD не отличается; без него merge положил бы поверх
     версию main.
   - Строки: `src/main/product/save-signal.ts:231-232`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Head c13022316. Round 1 (72c37b4b9): REJECTED by both lenses: the commands of the message, tried on real temporary repositories, lost or reverted the owner's edits (a reverted edit, commits on a detached HEAD, a rebase or merge in progress, ignored files, staged content, another branch, merge.autoStash). Round 2 (ea7635182): the commands were reshaped (read-only checks first, then index entries, then `merge --ff-only`, the index put back on a refusal); correctness VERIFIED after the same experiments under bash and zsh; tests REJECTED for one surviving mutant (mainBranch). Round 3 (c13022316, narrow): VERIFIED; both named mutants are red.
>
> Noted (low, no ticket): a file named only by an earlier save message whose script was refused and never run gets main's version when it was deleted or reverted before the move (the content is in main); the message asks to run that script first. An index.lock that appears between two steps leaves main's entries staged; files stay whole.
> Gate fast of round 1 was red on one test the diff does not touch (test/contract/harness-evals-outcome.test.ts:1033, a race of two processes under load; a ticket follows).
> Not verified: Windows Git Bash by hand (the CI jobs ran it), LFS, submodules.
>
> Review depth: medium — the ticket has no line, the default for a change that writes into the owner's checkout
> Review tokens: 309801

Code: `test/contract/harness-evals-outcome.test.ts:1033-1033` · key lines: 1033

```ts
  it('says how long the failed script ran, when it ended, which scripts ran beside it, the run folder and its last commands', async () => {
```

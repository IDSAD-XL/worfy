# Code story — worfy-polish 391: `qmd update` не обрывается из-за Project-а без папки ticket-ов, token аккаунта уходит только на github.com

Kind: pr · Epic: worfy-polish · Ticket: 391 · PR: - · Language: ru

## 1. Что было не так

qmd запускает строку `update:` в папке коллекции. У репозитория без `.scratch/` такой папки в git-копии нет, запуск не удаётся, и qmd заканчивает весь
`qmd update`: коллекции ниже не обновляются, и так каждый раз. Второе: token GitHub из `github.account` предлагался любому серверу, где лежит origin.

- Требование: [Что происходит](../issues/391-qmd-update-не-обрывается-без-папки-tickets-и-token-только-github.md#что-происходит)

## 2. Пустая папка в копии

Code: `harness/lib/qmd-copy.cjs:317-339` · key lines: 321, 326, 331, 333

```js
function keepFolders() {
    let copies
    let collections
    try {
        copies = readProfiles(() => {})
        collections = indexCollections()
    } catch {
        return
    }
    for (const { name, copy } of copies.filter((each) => fs.existsSync(path.join(each.copy, ".git")))) {
        for (const c of collections) {
            const folder = path.resolve(c.path.replace(/^~(?=[\\/]|$)/, q.home()))
            let there = folder // the part of the path that is there
            while (!fs.existsSync(there) && there !== path.dirname(there)) there = path.dirname(there)
            if (q.syncProfile(c.update) !== name || !within(there, copy)) continue
            try {
                fs.mkdirSync(folder, { recursive: true })
            } catch {
                // See the shortcut above.
            }
        }
    }
}
```

- Что делает: берёт из `index.yml` коллекции со строкой `qmd-sync-main` и создаёт их папки, если их нет, — только внутри git-копии, которая есть, и не по ссылке наружу. Profile, который не читается, пропускает. Не бросает ошибок.
- Почему здесь: ticket просит, чтобы Ticket-ы, которые появились позже, попадали в индекс сами, и не меняет qmd. Пустую папку git не видит, а checkout кладёт файлы в неё.
- Без него: один Project без Ticket-ов останавливал бы индекс всех Project-ов.
- Требование: [Что делаем](../issues/391-qmd-update-не-обрывается-без-папки-tickets-и-token-только-github.md#что-делаем)
- Риски и пробелы test-ов: файл или битая ссылка на месте папки всё ещё обрывает `qmd update` (комментарий `shortcut:`). `index.yml` со строкой, которую qmd не пишет, остаётся без починки, как и коллекция Project-а, удалённого с `--no-qmd`: его Profile-а уже нет. qmd в test-ах — замена, которая обрывается там же, где настоящий 2.8.3.

## 3. После любого исхода pull-а

Code: `harness/bin/qmd-sync-main:102-103` · key lines: 103

```js
// After the checkout, which takes away a folder whose last file left the branch, and after every failure below.
process.on("exit", () => keepFolders())
```

- Что делает: создаёт папки в самом конце script-а, после удачного checkout-а и после каждого отказа.
- Почему здесь: `qmd-sync-main` в списке файлов ticket-а. Checkout убирает папку, из которой ушёл последний файл, а строка следующей коллекции запускается в ней сразу после.
- Без него: удаление Ticket-ов из main обрывало бы то же самое обновление, которое его принесло.
- Требование: [Что происходит](../issues/391-qmd-update-не-обрывается-без-папки-tickets-и-token-только-github.md#что-происходит)
- Риски и пробелы test-ов: `qmd update`, набранный руками, не чинит папку, если она у первой коллекции с `qmd-sync-main`; её чинит следующий запуск script-а Harness.

## 4. Уже записанный index.yml

Code: `harness/lib/qmd-common.cjs:373-375` · key lines: 374

```js
        // Required here: that file requires this one.
        require("./qmd-copy.cjs").keepFolders()
        const update = spawnSync(...qmdCommand(qmd, ["update"]), options)
```

- Что делает: создаёт папки перед каждым `qmd update`, который запускают `qmd-mcp` и `qmd-refresh`.
- Почему здесь: ticket просит чинить и записанные раньше `index.yml`. `qmd-collections` для такого Project-а сам никто не запускает.
- Без него: индекс, который уже обрывается на первой же коллекции, обрывался бы и после обновления Harness.
- Требование: [Что делаем](../issues/391-qmd-update-не-обрывается-без-папки-tickets-и-token-только-github.md#что-делаем)
- Риски и пробелы test-ов: `require` стоит внутри функции, потому что два файла нужны друг другу; test запускает и фоновый процесс, где главный файл — `qmd-common.cjs`.

## 5. Token только для GitHub

Code: `harness/lib/qmd-common.cjs:248-250` · key lines: 248, 250

```js
const GITHUB_HELPER = "credential.https://github.com.helper"
const gitAuth = (account) =>
    account ? ["-c", `${GITHUB_HELPER}=`, "-c", `${GITHUB_HELPER}=!f() { echo username=x-access-token; echo password=$(gh auth token --hostname github.com --user ${account}); }; f`] : []
```

- Что делает: даёт git helper с token-ом и сброс прежних helper-ов только для `https://github.com`. Для другого адреса git этих настроек не применяет. `--hostname` нужен, потому что без него host меняет `GH_HOST`.
- Почему здесь: ticket просит одно место на три script-а и говорит, что git умеет ограничить helper адресом.
- Без него: свой сервер компании получал бы token GitHub, а credentials человека для этого сервера были бы отключены.
- Требование: [Что делаем](../issues/391-qmd-update-не-обрывается-без-папки-tickets-и-token-только-github.md#что-делаем)
- Риски и пробелы test-ов: адреса github.com проверяет `git credential fill` с теми же настройками, без сети; настоящий GitHub не вызывался. Origin по `http://github.com` token больше не получает. Чтобы в фоне git не спросил пароль для чужого сервера, там стоят переменные `NOBODY_TO_ASK`; окно Git Credential Manager на Windows не проверялось.

## 6. Что сознательно не меняли

Строка `update:` у коллекции Ticket-ов осталась: у Project-а без ADR, CONTEXT и lessons это единственная коллекция, которая обновляет копию. Копия, которую удалили целиком,
не создаётся заново: так решено раньше, и пустая папка на её месте помешала бы новому clone.

## 7. Как проверено

- `test/contract/harness-qmd-copy.test.ts` (85 test-ов) и `test/unit/no-github-git.test.ts` с `--repeats 9`: exit 0. До исправления первая версия этих test-ов дала 14 красных.
- Другие файлы test-ов модуля (qmd, подключение и удаление Project-а, First run, plugin): exit 0.
- `harness/bin/tests/`: `qmd-collections`, `qmd`, `project-connect`, `harness-home`, `eval-env`, `plugin-neutral`; `harness/hooks/tests/session-hooks`: exit 0. `pnpm lint`, `pnpm typecheck`: exit 0.
- 22 mutant-а первой версии и 21 после review, все красные; для одного пришлось исправить test.
- gate fast не запускался: полный run делает CI. Windows, настоящий qmd, настоящие GitHub и GitLab не проверялись.

## Проверить себя

### 1. Почему папка создаётся, а не убирается строка `update:`?
Ответ: у Project-а, где кроме Ticket-ов ничего нет, эта строка — единственный pull копии. Без неё Ticket-ы, которые появятся позже, в индекс не попали бы.
Строки: `harness/lib/qmd-copy.cjs:317-339`

### 2. Ticket-ы удалили из main. Почему то же обновление не обрывается на их коллекции?
Ответ: pull первой коллекции убрал папку вместе с последним файлом, и он же создал её заново при выходе.
Строки: `harness/bin/qmd-sync-main:102-103`

### 3. Origin лежит на GitLab, в Profile есть `github.account`. Что получит сервер?
Ответ: credentials, которые git знает для него сам. Helper с token-ом и сброс остальных относятся только к `https://github.com`.
Строки: `harness/lib/qmd-common.cjs:248-250`

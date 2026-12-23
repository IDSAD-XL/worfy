# Code story — worfy-polish 314: `getting-started-state.test.ts` висит на Mac: test читает настоящий путь `/home/…`

Kind: pr · Epic: worfy-polish · Ticket: 314 · PR: - · Language: ru

## 1. Что было не так

Папки демо в test-е нет, и worfy следит за ближайшей существующей папкой выше. Для `/home/someone/worfy-demo` это
`/home`, которую macOS отдаёт через automounter. Первый `open("/home")` ждал на этом Mac 74,5 s и держал event loop.

- Требование: [Что происходит](../issues/314-getting-started-state-висит-на-пути-home-на-mac.md#что-происходит)

## 2. Демо лежит в папке test-а

Code: `test/contract/getting-started-state.test.ts:41-52` · key lines: 51

```ts
let data: string
/**
 * The record of a demo whose folder is not there. startGettingStarted reads that path and watches the nearest folder
 * above it that is there, so it lies in the test's folder, two missing names deep: with a path under /home macOS opens
 * the mount point of its automounter, and the first open there can block for minutes.
 */
let DEMO: DemoRecord

beforeEach(() => {
  data = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-gs-state-')))
  DEMO = { projectId: 'demo-id', path: join(data, 'someone', 'worfy-demo'), profile: 'worfy-demo', cost: 'cheaper' }
})
```

- Что делает: перед каждым test-ом даёт демо путь во временной папке. Самой папки демо и папки над ней по-прежнему нет.
- Почему здесь: `DEMO` назван в «Где в коде».
- Без него: watch снова открывает `/home`, и test на `:285` может ждать минутами.
- Требование: [Что делаем](../issues/314-getting-started-state-висит-на-пути-home-на-mac.md#что-делаем)
- Риски и пробелы test-ов: зависший запуск не застигнут со стеком. Задержка 60 s на первом `open("/home")` роняет ровно этот test с тем же сообщением.

## 3. Выдуманный home Linux больше не под /home

Code: `test/contract/guard-policy-parity.test.ts:73-76` · key lines: 76

```ts
  // Both sides ask the disk about these made-up homes. None lies under /home: macOS serves that folder through its
  // automounter, and a call there can block for minutes.
  for (const [platform, home, xdg, appData, data, harness] of [
    ['linux', '/srv/someone', '/srv/someone/.xdg', null, '/var/worfy-data', '/opt/harness'],
```

- Что делает: сравнение областей guard-а и policy идёт на `/srv/someone`. Обе стороны ищут эти пути на диске, и раньше на macOS попадали в `/home`. То же в `harness/hooks/tests/guard-areas.test.sh`.
- Почему здесь: файл нашла запись вызовов, пункт 3 тикета просит исправить и такие.
- Без него: каждый такой вызов идёт через automounter.
- Требование: [Что делаем](../issues/314-getting-started-state-висит-на-пути-home-на-mac.md#что-делаем)
- Риски и пробелы test-ов: путь не во временной папке, как просит тикет: строка проверяет пути Linux и на Windows, где временная папка другого вида.

## 4. Где нужна только файловая система, home не передаётся

Code: `test/unit/auto-approve-roots.test.ts:235-236` · key lines: 236

```ts
    // No home: only the file system is asked for, and the made-up home would be looked for on this disk.
    const fs = rootsOf({ ...base, home: null, fs: undefined }).fs
```

- Что делает: берёт файловую систему по умолчанию, не давая `rootsOf` искать на диске выдуманный home.
- Почему здесь: файл нашла запись вызовов.
- Без него: 434 вызова к `/home` за один запуск файла.
- Требование: [Что делаем](../issues/314-getting-started-state-висит-на-пути-home-на-mac.md#что-делаем)
- Риски и пробелы test-ов: проверки `lstat`, `realpath` и `readdir` в этом test-е те же, home они не касались.

## 5. Что сознательно не меняли

- Timeout-ы, retry и код приложения: настоящий Project с отсутствующей папкой под `/home` по-прежнему откроет `/home`.
- Пути `/home/…`, которые остаются текстом: запись вызовов показала, что до диска они не доходят.

## 6. Как проверено

- Запись вызовов `fs` и запусков процессов в 125 test-файлах, где есть `/home`: до правки обращались три, после эти три — ни разу.
- Те же файлы под `sandbox-exec`, который убивает процесс при обращении к `/home`: изменённые зелёные, до правки были красные.
- Изменённые файлы vitest с `--repeats 9` — exit 0. `harness/hooks/tests/guard-areas.test.sh` — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему worfy открывал саму `/home`, хотя в test-е назван путь глубже?
Ответ: ни демо, ни папки над ним нет, а watch ставится на ближайшую папку, которая есть.
Строки: `test/contract/getting-started-state.test.ts:41-52`

### 2. Почему для строки Linux взят не путь во временной папке?
Ответ: строка сравнивает пути Linux на любой системе, а на Windows временная папка — путь вида `C:\…`.
Строки: `test/contract/guard-policy-parity.test.ts:73-76`

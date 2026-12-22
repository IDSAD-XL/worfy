# Code story — audit-2026-12-21 21: Link: путь UNC от peer-а получает отказ до обращения к файловой системе

Kind: pr · Epic: audit-2026-12-21 · Ticket: 21 · PR: - · Language: ru

## 1. Что было не так

Путь, который прислал peer (Linked machine), проверялся по realpath: лежит ли он внутри Project-ов. Но сам `realpath` пути
`\\host\share\x` на Windows обращается к `host` по SMB и отдаёт ему NTLM-данные входа. Отказ приходил уже после этого.

- Требование: [Что происходит](../issues/21-link-unc-путь-от-peer-а-отказ-до-обращения-к-файловой-системе.md#что-происходит)

## 2. Путь судится по тексту

Code: `src/main/link/caller.ts:52-64` · key lines: 52, 62, 63

```ts
const NO_LINKS: LinkFsSync = { isLink: () => null, readlink: (path) => path }

/**
 * Whether `path` names, by its text, a share or a device outside `projects`; always false off
 * Windows. realpath of such a path makes Windows contact the host and hand it the user's NTLM
 * credentials (src/main/remote-links.ts), so it is asked first. A Project may itself lie on a share:
 * its root counts as written and, for one on a mapped drive, as its real path, which is a UNC path.
 * A link inside a Project that leads to a share is not looked for here.
 */
function offTheMachine(path: string, projects: readonly { readonly path: string }[]): boolean {
  const outside = (roots: readonly string[]): boolean => walkLinksSync(path, roots, { paths: nativePath, links: NO_LINKS }) === 'remote'
  return outside(projects.map((project) => project.path)) && outside(projects.flatMap((project) => real(project.path) ?? []))
}
```

- Что делает: отвечает, называет ли путь share или device вне Project-ов. `walkLinksSync` получает `NO_LINKS`, где ссылок нет, и поэтому решает по одному тексту. Корни Project-ов берутся дважды: как записаны и, если этого мало, как realpath. Вне Windows ответ всегда `false`.
- Почему здесь: Ticket называет `caller.ts` в «Где в коде» и считает лексическую проверку достаточной. Разбор форм UNC уже есть в `remote-links.ts`, второго нет.
- Без него: либо peer заставляет Windows обратиться к чужому host-у, либо, при запрете любого `\\…`, перестаёт открываться Project на share: realpath файла на диске `Z:` — это UNC.
- Требование: [Что делаем](../issues/21-link-unc-путь-от-peer-а-отказ-до-обращения-к-файловой-системе.md#что-делаем)
- Риски и пробелы test-ов: ссылка внутри Project-а, которая ведёт на share, не проверяется. `\\?\C:\…` с `..` теперь получает отказ. На настоящем share не проверено.

## 3. Отказ до realpath

Code: `src/main/link/caller.ts:67-70` · key lines: 68

```ts
export function realInsideProjects(path: string, projects: readonly { readonly path: string }[]): string | null {
  if (offTheMachine(path, projects)) return null
  const target = real(path)
  if (target === null) return null
```

- Что делает: сначала спрашивает `offTheMachine`, и только потом `real(path)`. `null` здесь — прежний отказ `insideProjects` с прежним текстом.
- Почему здесь: Ticket разрешает проверку «в `real()` или до него в `realInsideProjects`». `real` зовут и для корней Project-ов, а они могут лежать на share.
- Без него: `real(path)` обращается к host-у из пути peer-а.
- Требование: [Что делаем](../issues/21-link-unc-путь-от-peer-а-отказ-до-обращения-к-файловой-системе.md#что-делаем)
- Риски и пробелы test-ов: `realProjectRoot` сам проверки не делает; `projectRootOf` зовёт `insideProjects` раньше него.

## 4. Test: файловую систему о пути peer-а не спрашивают

Code: `test/unit/link-caller.test.ts:186-190` · key lines: 188, 189

```ts
  ])('%s is refused, and the file system is asked about nothing but the Project roots', (path) => {
    const all = [local, onShare, mapped]
    expect(() => caller.insideProjects({ sender: linkSender }, path, () => all, 'the file')).toThrow(`the file ${path} is outside the Projects of this Machine`)
    expect(asked.filter((each) => !all.some((project) => project.path === each))).toEqual([])
  })
```

- Что делает: для десяти форм пути требует отказ и смотрит, о чём спрашивали `realpath` и `lstat`: только о корнях Project-ов. `node:path` подменён на `path.win32`, `node:fs` — на диск в памяти, поэтому test идёт на любой системе.
- Почему здесь: п. 1 «Готово, когда»; файл test-а назван в Ticket-е.
- Без него: проверка после `realpath` давала бы тот же отказ, и утечку никто бы не заметил.
- Требование: [Готово, когда](../issues/21-link-unc-путь-от-peer-а-отказ-до-обращения-к-файловой-системе.md#готово-когда)
- Риски и пробелы test-ов: SMB не моделируется, проверяется только отсутствие вызова.

## 5. Что сознательно не меняли

- Ссылки на share внутри Project-а: Ticket просит лексическую проверку, защита — от ошибочного пути.
- `realExisting` и `realProjectRoot`: путь доходит до них после `insideProjects`.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/link-caller.test.ts` — без правки exit 1 (10 test-ов отказа), с правкой exit 0; с `--repeats 9` — exit 0.
- Mutant-ы: без realpath корней, без записанных корней, проверка не только на Windows — каждый exit 1.
- `gate fast` не запускался: полный набор — в CI.

## Проверить себя

### 1. Почему нельзя отказать каждому пути, который начинается с двух слэшей?
Ответ: Project может лежать на share или на подключённом диске; тогда путь внутри него — UNC, и раньше он проходил. Отказ получает только путь вне корней.
Строки: `src/main/link/caller.ts:52-64`

### 2. Почему в test-е разрешены обращения к корням Project-ов?
Ответ: realpath корня нужен, чтобы узнать Project на подключённом диске. Корни выбрал владелец, их host не выбирает peer.
Строки: `test/unit/link-caller.test.ts:186-190`

### 3. Почему проверка стоит в `realInsideProjects`, а не внутри `real`?
Ответ: `real` зовут и для корня Project-а, а он сам может быть на share. Там отказ сломал бы такой Project.
Строки: `src/main/link/caller.ts:67-70`

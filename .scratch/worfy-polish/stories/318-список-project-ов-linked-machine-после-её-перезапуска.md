# Code story — worfy-polish 318: Linked machine: свежий список Project-ов после её перезапуска; ключи Changes различают Machine

Kind: pr · Epic: worfy-polish · Ticket: 318 · PR: - · Language: ru

## 1. Что было не так

Список Project-ов Linked machine несёт `revision` — счётчик в памяти её worfy. После перезапуска он снова с 0, и боковая панель
отбрасывала свежий список как старый. А отправленные комментарии и прочитанные head-ы в Changes хранились под ключом без Machine:
один путь на двух Mac даёт один id Project-а, и отправленное на одной было видно на другой.

- Требование: [Что происходит](../issues/318-список-project-ов-linked-machine-после-её-перезапуска.md#что-происходит)

## 2. Первый список нового соединения принимается при любом revision

Code: `src/renderer/projects/useProjects.ts:323-328` · key lines: 324, 325, 326

```ts
function hearList(key: string, following: Following, state: ProjectsState): void {
  if (followed.get(key) !== following) return
  if (following.heard) return acceptListOf(key, state)
  following.heard = true
  setList(key, { state })
}
```

- Что делает: отбрасывает список, услышанный в прежнем соединении; первый список нового ставит без сравнения; дальше отдаёт его `acceptListOf`, где остаётся больший `revision`.
- Почему здесь: Ticket называет этот файл и правило: первый ответ нового соединения при любом `revision`, дальше как было, а событие раньше ответа не заменяется более старым ответом.
- Без него: Machine показана «Online» со старым списком, пока её счётчик не догонит прежний или окно не загрузится заново.
- Требование: [Что делаем](../issues/318-список-project-ов-linked-machine-после-её-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: ответ «Add project» и «Remove from list» первым словом не считается: до первого списка он идёт по прежнему правилу. Две настоящие Machine не проверены.

## 3. Соединение узнаётся само, а не по version

Code: `src/renderer/projects/useProjects.ts:334-350` · key lines: 339, 340, 342, 347, 348

```ts
function followList(machine: string | null, version: string): void {
  const key = listKey(machine)
  const before = followed.get(key)
  if (before?.version === version) return
  before?.stop()
  const following: Following = { version, stop: () => undefined, heard: false }
  followed.set(key, following)
  try {
    following.stop = subscribeOn(machine, 'projects.changed', (state) => hearList(key, following, state))
  } catch (error) {
    console.error('projects.changed: cannot subscribe', error)
  }
  void invokeOn(machine, 'projects.list').then((result) => {
    if (result.ok) hearList(key, following, result.value)
    else if (followed.get(key) === following) setList(key, { error: result.error })
  })
}
```

- Что делает: заводит новую запись `following` на каждую `version` и отдаёт её и подписке, и ответу на `projects.list`. Отказ прежнего вызова тоже не берётся.
- Почему здесь: `followList` назван в Ticket-е. Сравнение записи вместо `version` нужно, когда Machine пропала и вернулась с той же `version`, пока main ещё не назвал новую.
- Без него: поздний ответ прежнего соединения занял бы место первого, и свежий список с меньшим `revision` снова был бы отброшен.
- Требование: [Что делаем](../issues/318-список-project-ов-linked-machine-после-её-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: порядок сообщений задаёт test, а не настоящая связь.

## 4. Ключи Changes называют Machine

Code: `src/renderer/changes/ticket-key.ts:9-13` · key lines: 10, 12

```ts
export function ticketKey(projectId: string, epic: string, num: number): string {
  const machine = windowMachine()
  const key = `${projectId}/${epic}/${num}`
  return machine === null ? key : `${machine}/${key}`
}
```

- Что делает: строит ключ отправленных комментариев и прочитанных head-ов. В окне на этой Machine он прежний, в окне на Linked machine впереди её id.
- Почему здесь: Ticket просит ключи как у камеры Canvas, `cameraKey` в `src/main/layout/viewports.ts`. Одно место на оба ключа: `sentLinesKey` и `seenHeadsKey` теперь оба — эта функция.
- Без него: комментарий, отправленный на одной Machine, показан как отправленный и на другой.
- Требование: [Что делаем](../issues/318-список-project-ов-linked-machine-после-её-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: прежний ключ Machine не называл и читается как ключ этой. Отправленное раньше в окне на Linked machine там больше не показано.

## 5. Что сознательно не меняли

- `acceptProjectsState`: список Machine самого окна живёт по прежнему правилу.
- `src/renderer/changes/line-comments.tsx`: Machine берётся внутри ключа, вызовы те же.
- Старые записи не переносятся: по ним нельзя сказать, на какой Machine они сделаны.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/use-projects.test.tsx test/unit/add-project-machine.test.tsx test/unit/changes-tray.test.tsx --repeats 9` — exit 0, 78 test-ов. На прежнем коде 7 новых красные.
- 31 файл test-ов боковой панели, Changes, настроек Project-а и страниц документации — exit 0.
- 10 mutant-ов — каждый exit 1.
- `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Пришло событие с revision 1, затем ответ с revision 0, а прежний список был с revision 7. Что останется?
Ответ: список события. Он первый в новом соединении и принят без сравнения с 7, а ответ 0 уже сравнивается с 1 и отброшен.
Строки: `src/renderer/projects/useProjects.ts:323-328`

### 2. Почему мало сравнить version при ответе?
Ответ: Machine может пропасть и вернуться с той же version. Тогда ответ прежнего вызова прошёл бы проверку и занял место первого.
Строки: `src/renderer/projects/useProjects.ts:334-350`

### 3. Куда делись комментарии, отправленные раньше в окне на Linked machine?
Ответ: они остались под прежним ключом, а он теперь только ключ этой Machine. В окне на Linked machine ключ начинается с её id, и там они не читаются.
Строки: `src/renderer/changes/ticket-key.ts:9-13`

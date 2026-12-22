# Code story — audit-2026-12-21 03: Codex: «Accept for this Session» помнит вид запроса, cwd, network host и `grantRoot`, а не только текст

Kind: pr · Epic: audit-2026-12-21 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Ответ «Accept for this Session» gate разрешений хранит под ключом `remember` запроса, а без него — под `subject`,
подписью карточки. Driver Codex ключ не задавал, поэтому запоминался только текст команды или список файлов. Та же
команда в другой папке, с запросом сети к другому host или как ввод в уже идущую команду проходила без карточки; так
же проходило изменение тех же файлов с `grantRoot` — правом писать под целой папкой до конца Session.

- Требование: [Что происходит](../issues/03-codex-accept-for-this-session-помнит-вид-cwd-host-и-grantroot.md#что-происходит)

## 2. Ключ — список частей, а не склеенная строка

Code: `src/main/vendors/codex/approvals.ts:57-61` · key lines: 61

```ts
/**
 * What "Accept for this Session" of an approval remembers (PermissionAsk.remember): `parts`, which tell the
 * approval from another one. JSON keeps the parts apart, whatever text they hold, and writes an absent one as null.
 */
const rememberKey = (...parts: readonly unknown[]): string => JSON.stringify(parts)
```

- Что делает: превращает части ключа в JSON-массив.
- Почему здесь: Ticket называет `src/main/vendors/codex/approvals.ts` в «Где в коде» и просит «стабильный ключ»; почему именно JSON, записано в комментарии: части не сливаются, какой бы текст в них ни был.
- Без него: файл `a, b` и два файла `a` и `b` дали бы один ключ, как давал один `subject`.
- Требование: [Что делаем](../issues/03-codex-accept-for-this-session-помнит-вид-cwd-host-и-grantroot.md#что-делаем)
- Риски и пробелы test-ов: ключ живёт только в памяти Session, поэтому смена его формы ничего сохранённого не ломает; сам формат строки test не закрепляет, только поведение gate.

## 3. Команда: вид, текст, папка, environment, host и protocol

Code: `src/main/vendors/codex/approvals.ts:83-89` · key lines: 86, 89

```ts
    const command = text(request.params.command) ?? (item?.type === 'commandExecution' ? text(item.command) : null)
    const cwd = text(request.params.cwd) ?? (item?.type === 'commandExecution' ? text(item.cwd) : null)
    const { kind, environmentId, networkApprovalContext: network } = request.params
    return {
      ...common,
      subject: command ?? `a command (item ${request.params.itemId})`,
      ...(command === null ? {} : { remember: rememberKey(kind ?? 'command', command, cwd, environmentId, network?.host, network?.protocol) }),
```

- Что делает: задаёт `remember` из `kind`, команды, `cwd`, `environmentId` и, если это запрос сети, host и protocol. Запрос без `kind` считается командой: так схема Codex описывает старые версии. У команды без имени ключа нет, как нет и ответа на всю Session.
- Почему здесь: п. 1 «Что делаем», `environmentId` добавлен по первому раунду review; `subject` карточки остаётся прежним, это тоже записано там.
- Без него: принятый `ls` в одной папке пропускал бы `ls` в любой другой.
- Требование: [Что делаем, п. 1](../issues/03-codex-accept-for-this-session-помнит-вид-cwd-host-и-grantroot.md#что-делаем)
- Риски и пробелы test-ов: Codex 0.166.0 шлёт запрос сети с `command: null` и `cwd: null`, поэтому ответа на всю Session на нём нет, и host с protocol в ключе работают только для запроса, который назвал команду; оба вида закрыты test-ами. Настоящий Codex не запускался, запросы в test-ах построены по fixture.

## 4. Изменение файлов: пути, `move_path` и `grantRoot`

Code: `src/main/vendors/codex/approvals.ts:97-105` · key lines: 100, 101, 105

```ts
  const changes = item?.type === 'fileChange' && Array.isArray(item.changes) ? item.changes : []
  const paths = changes.map((change) => change.path)
  // Where each file is written: its path and, for an update that renames it, the new one.
  const places = changes.map(({ path, kind }) => [path, kind.type === 'update' ? kind.move_path : null])
  const grantRoot = text(request.params.grantRoot)
  return {
    ...common,
    subject: paths.length > 0 ? paths.join(', ') : `file changes (item ${request.params.itemId})`,
    ...(paths.length > 0 ? { remember: rememberKey('fileChange', places, grantRoot) } : {}),
```

- Что делает: ключ изменения файлов — путь каждого файла вместе с его новым местом при переименовании и папка, под которой Codex просит писать дальше (`null`, если не просит).
- Почему здесь: п. 2 «Что делаем»; `grantRoot` раньше шёл только в `blockedPath`. `move_path` добавлен по первому раунду review: туда Codex тоже пишет.
- Без него: право на папку и запись в новое место выдавались бы из памяти, без карточки.
- Требование: [Что делаем, п. 2](../issues/03-codex-accept-for-this-session-помнит-вид-cwd-host-и-grantroot.md#что-делаем)
- Риски и пробелы test-ов: сам diff и вид изменения (добавить, править, удалить) в ключ не входят: принятые файлы Codex дальше меняет без вопроса. Карточка нового места файла не показывает, это worfy-polish 266.

## 5. Что сознательно не меняли

- `src/main/agent/permissions.ts`: файл Ticket-а worfy-polish 256. Его комментарий о «subject Codex» теперь устарел, это отмечено в отчёте.
- Unattended-путь: политика и карточка на парковке поле `remember` не читают.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/codex-items.test.ts` — до правки exit 1 (5 новых test-ов красные), после — exit 0.
- Тот же запуск вместе с `permission-card`, `codex-session`, `auto-approve-codex`, `codex-orchestrator` и `permissions` — exit 0, 278 test-ов.
- 5 test-ов первого раунда и 2 test-а второго (`move_path`, `environmentId`) были красными до своей правки; test на настоящий вид запроса сети закрепляет то, что уже работало.
- 14 mutant-ов ключа (убрана каждая часть по очереди, склеены места файлов, убран сам `remember`, ключ у команды без имени) — каждый даёт exit 1.
- `gate fast` на первом head — exit 2: 4 красных test-а в файлах, которых PR не касается (`masking-engine`, `status-by-app-env`, `terminal-snippet`, `message-input-attach`). Ответ gate на последнем head — в описании PR.

## Проверить себя

### 1. Владелец принял `ls` на всю Session, затем Codex прислал тот же текст с `kind: writeStdin`. Что увидит владелец?
Ответ: новую карточку: `kind` — первая часть ключа, и ввод в идущую команду не равен запуску команды.
Строки: `src/main/vendors/codex/approvals.ts:83-89`

### 2. Приняли изменение файла с `grantRoot`, а потом пришло то же изменение без него. Почему карточка откроется снова?
Ответ: на месте `grantRoot` в ключе стоит `null`, ключи разные; ответ на один запрос не покрывает другой, даже более узкий.
Строки: `src/main/vendors/codex/approvals.ts:97-105`

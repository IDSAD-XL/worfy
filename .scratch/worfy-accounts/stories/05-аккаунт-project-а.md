# Code story — worfy-accounts 05: Аккаунт Project-а — поле настроек, явная привязка, выбор в Add project, смена с подтверждением

Kind: pr · Epic: worfy-accounts · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 03 на Machine есть список Vendor account, но Project ни на какой аккаунт не указывает: в настройках
Project-а есть только `defaultVendor`. Нельзя ни выбрать аккаунт при Add project, ни сменить его, а появление второго
аккаунта никак не закрепляет прежние Project-ы за первым.

- Требование: [Что происходит](../issues/05-аккаунт-project-а.md#что-происходит)

## 2. Поле `vendorAccounts` рядом с `defaultVendor`

Code: `src/main/projects/settings.ts:79-84` · key lines: 83, 84

```ts
  // Nor is `vendorAccounts` (worfy-accounts ticket 05): only writeProjectVendorAccounts changes the account of a Project,
  // so a client that does not know the field, or sends an old value of it, never moves the Project to another account.
  // Absent from the file, it stays absent: a key left undefined is not written.
  writeJsonFile(settingsPath(projectDataDir), projectSettingsSchema, {
    ...others,
    vendorAccounts: read().vendorAccounts,
```

- Что делает: при любом сохранении настроек (`projects.settings.set`) поле берётся из файла, а не из того, что прислал
  клиент. Само поле объявлено в `src/shared/projects/action-templates.ts` — id аккаунта на Vendor-а; нет записи —
  первый аккаунт (`projectVendorAccount`).
- Почему здесь: Ticket называет `src/main/projects/settings.ts` и требует «сохранение поля от старого клиента»; запись
  только через свой путь сделана как у `integrations` — иначе Save настроек мог бы сменить аккаунт без подтверждения
  со смены (п. 3).
- Без него: Linked machine на старой сборке стирала бы поле своим Save, а новая — меняла бы аккаунт в обход остановки
  Session-ов.
- Требование: [Что строить, п. 1](../issues/05-аккаунт-project-а.md#что-строить)
- Риски и пробелы test-ов: Vendor, которого версия не знает, при чтении отбрасывается и при следующей записи пропадёт —
  так же, как у `defaultVendor`.

## 3. Явная привязка к первому аккаунту

Code: `src/main/projects/accounts.ts:59-62` · key lines: 60, 61, 62

```ts
export function bindProjectsToFirstAccount(projects: AccountProjects, accounts: readonly VendorAccount[], vendor: VendorId): string[] {
  const ofVendor = accounts.filter((account) => account.vendor === vendor)
  const first = ofVendor[0]
  if (ofVendor.length < 2 || first === undefined) return []
```

- Что делает: когда у Vendor-а два аккаунта и больше, пишет id первого всем Project-ам Machine, у которых записи для
  этого Vendor-а нет; Project с выбранным аккаунтом не трогает. `addMachineVendorAccount` вызывает её после
  `VendorAccountStore.add`.
- Почему здесь: решение владельца 14 — «Со вторым аккаунтом Project-ы, которые уже есть, явно привязываются к первому».
- Без него: Project без записи читался бы как «первый аккаунт» — то же поведение, но без явной записи, которую видит
  человек и Linked machine.
- Требование: [Что строить, п. 1](../issues/05-аккаунт-project-а.md#что-строить)
- Риски и пробелы test-ов: привязку после добавления делает канал `vendors.addAccount` Ticket-а 04
  (`src/main/ipc/vendors.ts`), с обоими видами папки; Remove там же называет Project-ы, чьи настройки указывают на
  аккаунт (`projectsUsingAccount`). Оба проверяет `test/contract/vendors-accounts-ipc.test.ts`. Кнопки Add account в
  интерфейсе пока нет (Ticket 08).

## 4. Смена: сначала Autopilot, потом подтверждение, потом остановка

Code: `src/main/projects/accounts.ts:158-171` · key lines: 158, 161, 164, 167, 169, 170

```ts
    if (await this.deps.autopilotRuns(project.id)) return { status: 'autopilot' }
    const sessions = await this.deps.sessions()
    const running = this.running(sessions, project, vendor)
    if (running.some((session) => !stop.includes(session.sessionId))) {
      return { status: 'confirm', sessions: running.map(({ sessionId, name }): RunningSession => ({ sessionId, name })) }
    }
    await Promise.all(running.map((session) => sessions.close(session.sessionId)))
    // Something may have started while they stopped: a run is offered to stop first again, and a Session is named in a
    // new confirmation; the account never changes under it unasked.
    if (await this.deps.autopilotRuns(project.id)) return { status: 'autopilot' }
    const started = this.running(sessions, project, vendor)
    if (started.length > 0) return { status: 'confirm', sessions: started.map(({ sessionId, name }): RunningSession => ({ sessionId, name })) }
    writeProjectVendorAccounts(dir, { [vendor]: accountId })
    return changed(readProjectSettings(dir))
```

- Что делает: при идущем Autopilot run ничего не меняет и отвечает `autopilot`. Иначе собирает живые Session-ы
  Project-а (по папке, `projectForCwd`) этого Vendor-а и Session-ы неизвестного Vendor-а; пока `stop` не называет
  каждую, отвечает `confirm` с их именами и ничего не останавливает. Только после этого закрывает их и ждёт выхода.
  Потом проверяет ещё раз: если за это время начался run или Session, снова отвечает `autopilot` или `confirm`, и
  аккаунт не меняется. Иначе пишет аккаунт.
- Почему здесь: решение владельца 7 — смена с подтверждением, идущие Session-ы останавливаются; решение советника 9 —
  при идущем run сначала предложить остановить run. Сверка со списком `stop` — чтобы Session, начатая после
  подтверждения, не остановилась без нового подтверждения; запись после остановки — чтобы ни одна Session не шла под
  старым аккаунтом с уже записанным новым.
- Без него: смена останавливала бы Session-ы, которых человек не видел в подтверждении, или Wave Autopilot теряла бы
  Session-ы посреди работы.
- Требование: [Что строить, п. 3](../issues/05-аккаунт-project-а.md#что-строить)
- Риски и пробелы test-ов: имена Session-ов («Orchestrator», «Claude Code Session …») собирает
  `src/main/ipc/project-accounts.ts` из Orchestrator-ов и Session Node-ов приложения — contract test подаёт fake
  Session-ы с готовыми именами; этот сбор проверяет только e2e. Отказ `close` прерывает смену без записи.

## 5. Канал смены — `project`/`write`

Code: `src/shared/ipc/projects.ts:218-228` · key lines: 220, 226, 227

```ts
export const projectsAccountsSet = invokeChannel(
  'projects.accounts.set',
  z.object({ id: z.string().min(1), vendor: vendorIdSchema, accountId: z.string().min(1), stop: z.array(z.string().min(1)).optional() }),
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('changed'), settings: projectSettingsAnswerSchema }),
    z.object({ status: z.literal('confirm'), sessions: z.array(runningSessionSchema).min(1) }),
    z.object({ status: z.literal('autopilot') }),
  ]),
  'project',
  'write',
)
```

- Что делает: Linked machine с Full access меняет аккаунт Project-а, как Machine; с Read only adapter отказывает до
  обработчика. Выбор берётся из `projects.accounts.choices` (`project`/`read`) — только id и метки, без email.
- Почему здесь: решение советника 8 и ADR-0066; добавить аккаунт и войти — по-прежнему `local` каналы `vendors.*`.
- Без него: Linked machine не могла бы сменить аккаунт или, с меткой `read`, меняла бы его без Full access.
- Требование: [Что строить, п. 4](../issues/05-аккаунт-project-а.md#что-строить)
- Риски и пробелы test-ов: нет.

## 6. Add project пишет выбор до того, как Project станет активным

Code: `src/main/ipc/projects.ts:262-269` · key lines: 263, 265, 268, 269

```ts
  if (chosen === undefined || Object.keys(chosen).length === 0) return add(remote)
  const accounts = appProjectAccounts().checked(chosen)
  const before = listedIds()
  const result = await add(true)
  const id = addedId(result)
  if (id === null) return result
  if (!before.has(id)) appProjectAccounts().bindNew(id, accounts)
  if (!remote) store.select(id)
```

- Что делает: с выбором шага аккаунта Project добавляется без активации, новому Project-у пишется аккаунт, и только
  потом он становится активным. Project, который уже в списке, свой аккаунт сохраняет. Чужой id аккаунта — отказ до
  добавления.
- Почему здесь: Orchestrator стартует, когда Project становится активным (`src/main/agent/app-orchestrators.ts`), —
  запись после активации гонялась бы со стартом его Session.
- Без него: первая Session нового Project-а могла бы начаться на первом аккаунте вместо выбранного.
- Требование: [Что строить, п. 2](../issues/05-аккаунт-project-а.md#что-строить)
- Риски и пробелы test-ов: аккаунт, удалённый между проверкой и записью, `bindNew` заменяет первым аккаунтом Vendor-а,
  а не отказом: иначе Project остался бы в списке неактивным. Шаг в интерфейсе (`AddProjectAccounts`,
  `ProjectsSection.tsx`) — вне «Где в коде»: Ticket
  называл `add-project.ts`, а сам поток Add project живёт в `ProjectsSection.tsx` и `ConnectProject.tsx`.

## 7. Что сознательно не меняли

Согласие (Accept) Schedule-ов Project-а и его отпечаток (`src/main/schedules/`) не тронуты: снимает ли его смена
аккаунта — открытый вопрос владельцу (ADR-0118, п. 3). Session ещё не запоминает аккаунт и не идёт в его папке — это
Ticket-ы 06 и 08. Кнопки Add account нет.

## 8. Как проверено

- `node scripts/vitest-electron.mjs` по 95 файлам unit и contract test-ов затронутых модулей (новые
  `test/contract/project-accounts.test.ts`, `test/unit/project-account.test.tsx`, раздел в
  `test/contract/projects.test.ts`) — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты: Save пишет поле клиента — красный 1; остановка без подтверждения — красные 3; канал смены `read` —
  красный 1; запись выбора Add project в Project из списка вместо нового — красные 2; шаг аккаунта выбирает первый
  заранее — красный 1; привязка ждёт третьего аккаунта — красные 4.
- e2e `test/e2e/project-accounts.spec.ts` локально не запускался — его прогоняет CI.

## Проверить себя

1. Почему Save настроек Project-а не может сменить аккаунт, даже если клиент прислал `vendorAccounts`?
   - Ответ: `writeProjectSettings` всегда берёт поле из файла; меняет его только `writeProjectVendorAccounts`, которую
     зовёт смена с подтверждением — иначе Save обошёл бы остановку Session-ов.
   - Строки: `src/main/projects/settings.ts:84`
2. Что будет, если между подтверждением и нажатием «Stop Sessions and change» в Project-е началась новая Session?
   - Ответ: её id нет в `stop`, поэтому смена снова отвечает `confirm` с её именем и ничего не останавливает.
   - Строки: `src/main/projects/accounts.ts:161`
3. Почему Add project с выбором аккаунта добавляет Project сначала без активации?
   - Ответ: Orchestrator стартует при активации; аккаунт должен лежать в настройках до этого, иначе первая Session
     пошла бы на первом аккаунте.
   - Строки: `src/main/ipc/projects.ts:265`, `src/main/ipc/projects.ts:269`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Rebase only. PR #2815 (worfy-accounts 05) rebased onto main f61974654 after #2819 fixed the red main guard test; new head 1703c348c.
> git range-diff against the r2 head c64e37ffd: all 6 commits are identical (no line differs). The round-2 verdict stands. CI on c64e37ffd was red only on test/unit/vendor-homes-readers.test.ts, which was red on main itself until #2819.
> Implementer checks after the rebase: test/unit/vendor-homes-readers.test.ts 4 passed 0; pnpm typecheck 0; story-check 0.
>
> Review depth: medium — rebase check by the orchestrator
> Review tokens: not measured

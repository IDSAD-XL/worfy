# Code story — worfy-polish 447: Orchestrator после перезапуска, смены аккаунта и Update продолжает своё, а не чужое

Kind: pr · Epic: worfy-polish · Ticket: 447 · PR: - · Language: ru

## 1. Что было не так

После перезапуска, смены аккаунта или Update Orchestrator мог продолжить чужое или встать: «продолжай» уходило в новую пустую беседу, закрытый Orchestrator сам
открывался под прежним аккаунтом, старое слово об Update останавливало Epic, неудачная установка или упавшая следующая сборка оставляла его ждать, Limits писались чужому аккаунту, а ожидание сброса Limits терялось.

- Требование: [Что происходит и что делаем](../issues/447-orchestrator-restart-account-and-update.md#что-происходит-и-что-делаем)

## 2. После открытия беседа сверяется с записью

Code: `src/main/agent/continuity.ts:1046-1054` · key lines: 1048, 1053, 1054

```ts
    // Asked of the open one too: a closed Orchestrator starts a new session when its Project names another Vendor or
    // account by now, and what was cut off, and queued, belongs to the session before it (worfy-polish ticket 447).
    if (this.deps.replaced?.(project.id, sessionId) === true) {
      this.deps.notContinued?.(record.nodeId, countedAt)
      this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${REPLACED_REASON}`)
      // At a lift resume() gives the queue back.
      const back = lifted ? null : waitingOf(record)
      if (back !== null) await this.giveBack(back)
      return done('interrupted', REPLACED_REASON)
```

- Что делает: вопрос `replaced` задаётся ещё раз, когда Orchestrator уже открыт. Беседа другая — текст не уходит, а очередь возвращается held.
- Почему здесь: ticket называет `continuity.ts` и требует сверки после открытия: закрытый Orchestrator до открытия отвечает «нет».
- Без него: «worfy restarted at…» и очередь ушли бы в новую беседу другого Vendor-а или аккаунта.
- Требование: [Что происходит и что делаем](../issues/447-orchestrator-restart-account-and-update.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: оба случая (Vendor и аккаунт) проверены при старте и после снятия паузы. Настоящий Claude Code не запускался.

## 3. Закрытый Orchestrator сам не возвращается

Code: `src/main/agent/orchestrator.ts:1026-1031` · key lines: 1030, 1031

```ts
        if (event.state === 'closed') {
          if (this.entries.get(entry.projectId) === entry) this.entries.delete(entry.projectId)
          // Whoever closed it wants no Session: the give-back that waited, its grace time included, is off (worfy-polish
          // ticket 447). The next open() starts one, under the Project's account of then.
          this.cancelGrace(entry)
          entry.wanted = null
```

- Что делает: на `closed` снимает таймер возврата и забывает, какой Session он ждал.
- Почему здесь: ticket прямо требует: на `closed` снимать таймер и `wanted`.
- Без него: через 30 секунд после «Stop Sessions and change» Orchestrator стартовал бы под прежним аккаунтом.
- Требование: [Что происходит и что делаем](../issues/447-orchestrator-restart-account-and-update.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: рядом закрыт ещё один путь: `setUnattended(false)` не ставит ожидание, если Orchestrator закрыли, пока он пробовал сменить режим. Отдельного test-а у этой строки нет.

## 4. Слово об Update, чей перезапуск уже был, выбрасывается

Code: `src/main/update/wave-boundary.ts:364-371` · key lines: 367, 368, 371

```ts
export function boundaryMessageOver(dir: string, stateFile: string): (text: string) => boolean {
  const wait = readUpdateState(stateFile).waveBoundary
  const install = lastInstall(dir)
  const installed = wait !== null && install !== undefined && sameCommit(install.sha, wait.sha) && Date.parse(install.at) >= Date.parse(wait.at)
  const holds = wait === null || wait.expired || installed ? null : wait.version
  return (text) => {
    const version = waveBoundaryVersion(text)
    return version !== null && version !== holds
```

- Что делает: сообщение «Update X is ready…» остаётся в очереди, только пока worfy ждёт перезапуска именно в X. Ожидание кончают установка этой сборки, 3 часа и выключатель.
- Почему здесь: ticket называет `src/main/update/`; остальные own-сообщения остаются, как закреплено в `live-sessions.test.ts`.
- Без него: после «Restart now» Orchestrator получал бы просьбу закончить Wave и ждал бы перезапуска, который уже был.
- Требование: [Что происходит и что делаем](../issues/447-orchestrator-restart-account-and-update.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сообщение узнаётся по первой строке текста. Если эту строку изменить, старые сообщения в очереди узнаваться не будут.

## 5. Неудачная установка тоже отвечает Orchestrator-у

Code: `src/main/update/wave-boundary.ts:351-356` · key lines: 353, 356

```ts
export function waveRestart(dir: string, running: string): WaveRestart | null {
  const record = lastInstall(dir)
  if (record?.waveBoundary === undefined || running === '') return null
  const at = Date.parse(record.at)
  if (!Number.isFinite(at)) return null
  return { version: record.version, at, projects: record.waveBoundary, ...(sameCommit(running, record.sha) ? {} : { failed: true as const }) }
```

- Что делает: раньше при другом commit-е ответом был `null`, теперь ответ несёт `failed`, и текст говорит «worfy was not updated to X; continue <epic>.».
- Почему здесь: ticket называет `wave-boundary.ts:317` и требует одного сообщения без повторной установки.
- Без него: Orchestrator, которому обещали продолжение, не получал бы ничего, и Epic стоял бы.
- Требование: [Что происходит и что делаем](../issues/447-orchestrator-restart-account-and-update.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: неизвестный commit запущенной копии по-прежнему не даёт сообщения. Настоящая неудачная установка не запускалась.

## 6. Сборка, вытеснившая объявленный Update, упала

Code: `src/main/update/wave-boundary.ts:234-247` · key lines: 240, 241, 247

```ts
  private letGo({ version, projects }: NonNullable<UpdateState['waveBoundary']>): void {
    const at = this.now().getTime()
    const ids = projects.map((project) => project.projectId)
    changeUpdateState(
      (state) => ({
        ...state,
        waveBoundary: null,
        waveHeld: [...state.waveHeld.filter((each) => !ids.includes(each.projectId)), ...projects.map((project) => ({ ...project, version, at, failed: true as const }))],
      }),
      this.options.stateFile(),
    )
    this.log(`the build that replaced ${version} failed: no restart at a Wave boundary comes, ${ids.length} Orchestrator(s) told of it go on`)
    this.options.onChange?.()
    if (ids.length > 0) this.options.goOn?.(ids)
```

- Что делает: если вместо готового X собирали Y и Y упал, запись о X очищается, а Wave каждого Project-а, которому сказали, переходит в `waveHeld` с `failed` и уходит сразу.
- Почему здесь: дополнение к пункту 4 ticket-а: одно сообщение каждому Project-у, и с перезапуском worfy между `building` и `failed` тоже.
- Без него: перезапуска не было бы, 3 часа уже никто не считал бы, и Epic-и стояли бы молча.
- Требование: [Что происходит и что делаем](../issues/447-orchestrator-restart-account-and-update.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: запись и `waveHeld` меняются одной записью файла: worfy, упавший сразу после неё, пошлёт сообщение при старте. Сборка в test-ах — подставленное состояние, настоящего `pnpm package` не было.

## 7. Limits идут аккаунту запуска

Code: `src/main/agent/limits.ts:487-492` · key lines: 489

```ts
  observe(factory: QueryFactory, accountOf: (cwd: string) => string | null): QueryFactory {
    return async (request) => {
      const limits = this.of(request.account ?? accountOf(request.cwd))
      return observeMessages(await factory(request), (message) => {
        try {
          limits.recordSdkMessage(message)
```

- Что делает: аккаунт берётся из запроса, с которым Session запущена, а у Session без него — у Project-а, как раньше.
- Почему здесь: ticket: «Аккаунт запуска едет в запросе».
- Без него: после смены аккаунта расход старой Session показывался бы у нового.
- Требование: [Что происходит и что делаем](../issues/447-orchestrator-restart-account-and-update.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: только Claude Code: окна Codex пишутся в другом месте, и это не менялось.

## 8. Перезапуск ради Update записывает ожидания Limits

Code: `src/main/ipc/update.ts:495-499` · key lines: 496

```ts
export function quitForUpdate(): void {
  keepLimitsWaits(updateStateFile())
  const grace = appQuitGrace()
  if (grace === null) app.quit()
  else void grace.leave('update')
```

- Что делает: перед выходом ради Update ожидания пишутся в состояние Update. Любой другой выход не пишет ничего.
- Почему здесь: решение в ticket-е: перезапуск, который worfy делает сам, ожидание сохраняет, а выход человеком отменяет.
- Без него: продолжение после сброса Limits не ушло бы никогда.
- Требование: [Что происходит и что делаем](../issues/447-orchestrator-restart-account-and-update.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: через эту функцию идут и «Restart now», и roll back: ожидание сохраняют и они. Ожидание повтора после API error не сохраняется.

## 9. Старт взводит ожидание снова

Code: `src/main/agent/app-orchestrators.ts:732-743` · key lines: 734, 739, 743

```ts
async function waitOnForLimits(worked: (projectId: string) => boolean): Promise<void> {
  const projects = projectStore()
  for (const wait of takeLimitsWaits(updateStateFile(), appNow() - CONTINUE_WITHIN_MS)) {
    const { projectId, sessionId, vendor } = wait
    try {
      const project = projects.find(projectId)
      if (project === undefined || worked(projectId) || !autoContinueOn(projectId)) continue
      if (heldWaves(updateStateFile()).some((held) => held.projectId === projectId && held.settled !== true)) continue
      const record: LiveSession = { nodeId: ORCHESTRATOR_KIND, kind: 'orchestrator', vendor, vendorSessionId: sessionId, state: 'idle', queue: { items: [], held: false }, runId: null, lastEventAt: 0, continuedAt: [] }
      const reason = await allPreviousGone(restartCheckParts(), record, { id: projectId, root: project.path, dataDir: projects.dataDir(projectId) })
      const session = reason === null ? await sharedOrchestrators().openSession(projectId) : null
      if (session?.sdkId === sessionId && !worked(projectId) && sharedOrchestratorContinue().restoreLimitsWait(wait)) continue
```

- Что делает: берёт записанное один раз, открывает Orchestrator и взводит ожидание, если беседа та же, никто в ней не работал и Auto-continue включён.
- Почему здесь: ticket требует взвести ожидание при старте без второго запроса подтверждения; правило часа взято у оборванного хода.
- Без него: записанное ожидание никто бы не прочитал.
- Требование: [Что происходит и что делаем](../issues/447-orchestrator-restart-account-and-update.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отказ виден только в журнале приложения. Настоящего перезапуска приложения не было.

## 10. Что сознательно не меняли

- Правила Harness о границе Wave: файла нет в ticket-е. Нового текста «worfy was not updated to…» они не называют.
- Окна Limits у Codex: Session любого аккаунта пишет их первому аккаунту. Это вынесено в отчёт.
- ADR-0108: нужен ли ему Amendment о пунктах 4 и 6, решает Orchestrator.

## 11. Как проверено

- До исправления новые test-ы всех шести пунктов и дополнения к пункту 4 красные: exit 1.
- Изменённые test-файлы с `--repeats 9`: 275 test-ов зелёные. Красным остался прежний «takes Autopilot as at work until its module is loaded» из `update-wiring.test.ts`: он верен только при первом прогоне в процессе, и без повторов зелёный. Новый test того же файла после правки прогнан с повторами отдельно: exit 0.
- 113 test-файлов continuity, Orchestrator-а, Update, Limits и соседних модулей и test-ы страниц документации: exit 0. `pnpm typecheck`, eslint изменённых файлов: exit 0.
- 31 mutant нового кода, все красные.

## Проверить себя

### 1. Почему `replaced` спрашивают второй раз, если его уже спросили до открытия?

Ответ: закрытый Orchestrator ещё не имеет беседы и отвечает «нет»; какая она, видно только после открытия.
Строки: `src/main/agent/continuity.ts:1046-1054`

### 2. Человек нажал «Restart now», сборка установилась, а слово о ней стояло в очереди. Почему оно не уйдёт?

Ответ: установка этой сборки не раньше начала ожидания делает `installed` истиной, `holds` становится `null`, и сообщение выбрасывается.
Строки: `src/main/update/wave-boundary.ts:364-371`

### 3. Что отличает выход человеком от перезапуска ради Update для ожидания Limits?

Ответ: ожидания пишет только `quitForUpdate`; после другого выхода старт ничего не находит.
Строки: `src/main/ipc/update.ts:495-499`

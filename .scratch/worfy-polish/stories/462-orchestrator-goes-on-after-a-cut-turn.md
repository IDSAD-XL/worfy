# Code story — worfy-polish 462: Продолжение Epic-а после оборванного хода: пауза, падение, Masking

Kind: pr · Epic: worfy-polish · Ticket: 462 · PR: - · Language: ru

## 1. Что было не так

После перезапуска worfy шлёт Orchestrator-у сначала сообщение об оборванном ходе, потом «continue <epic>». Первое само считалось работой, которая занимает место Epic-а. Если между ними нажимали паузу или worfy падал, «continue <epic>» не уходило, и Epic стоял.
Упрощённая версия узнавала свои сообщения по тексту. Masking этот текст меняет, а человек может набрать такой же.

- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)

## 2. Session говорит, чьё это сообщение

Code: `src/main/agent/queue.ts:39-40` · key lines: 40

```ts
export const promptMarks = ({ own, beside, run, asked, update }: MessageMarks): PromptMarks =>
  (own === true || beside === true) && run === undefined && asked !== true ? { own: true, ...(update === undefined ? {} : { update }) } : {}
```

- Что делает: событие `prompt` несёт `own`, когда worfy продолжает работу, которая у Session уже есть, или просит о чём-то рядом с ней. Сообщение Autopilot Run-а и отпущенное человеком через «Send queued» его не несут. То же самое можно спросить о каждом сообщении, которое ещё ждёт в очереди.
- Почему здесь: ticket просит узнавать сообщение не по строке. Метка стоит на самом сообщении с момента отправки, и на обоих Vendor-ах путь один.
- Без него: с Masking сообщение worfy считается чужим, а такой же текст человека — своим.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `own` и `update` видят и окна, и Linked machine, они их не используют.

## 3. Очередь, возвращённая после перезапуска, получает свою метку

Code: `src/main/agent/continuity.ts:299-300` · key lines: 299, 300

```ts
    if (text !== null) session.send(text, [], { own: true })
    if (items.length > 0) session.adoptQueue({ items: items.map((item) => ({ ...item, beside: true })), paused: queue.paused })
```

- Что делает: сообщение о ходе уже было `own`, сообщения очереди получают `beside`. С той же меткой уходит просьба сохранить `docs/product`.
- Почему здесь: здесь worfy возвращает и то и другое. Метка `own` не подходит: сообщение worfy, ход которого не начался, при выходе worfy или смерти процесса не возвращается, а сообщение человека и просьба о сохранении пропасть не должны.
- Без него: очередь, ушедшая вслед за сообщением о ходе, отнимает место у «continue <epic>».
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после второго перезапуска вся очередь снова считается возвращённой. Поэтому Wave, которую держит сообщение человека, в файле помечена снятой (раздел 5).

## 4. Что занимает место Wave, а что нет

Code: `src/main/agent/app-orchestrators.ts:601-613` · key lines: 602, 604, 608, 611

```ts
    if (working) {
      if (event.type !== 'prompt' && finishing.has(projectId)) return
      worked.add(projectId)
      if (event.type === 'prompt' && carriesOn(projectId, event)) {
        finishing.add(projectId)
        return
      }
      if (ledElsewhere.has(projectId)) return
      ledElsewhere.add(projectId)
      // The Wave of a restart is not its to get any more, at a later start either.
      settleHeldWave(projectId)
    }
    // Back with a person, after a Run: a queue that waited for that goes back too.
```

- Что делает: любое сообщение значит, что Orchestrator работал (`worked`): по этому решается ожидание Limits. Место Wave (`ledElsewhere`) занимает только чужое, и тогда Wave снимается и в файле, для следующего старта.
- Почему здесь: файл назван в ticket-е. Раньше на оба вопроса отвечал один `worked`, а ответы разные.
- Без него: пауза, нажатая ещё раз, или падение worfy теряет «continue <epic>». Удержанная очередь ничего не отправляет, поэтому `worked` не ставит, и ожидание Limits начинается снова.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ход, который начался без сообщения (отчёт фоновой задачи), после первого `own` место Wave не занимает.

## 5. Сообщение человека, которое ещё ждёт в очереди

Code: `src/main/agent/continuity.ts:614-629` · key lines: 620, 621, 623, 627, 628, 629

```ts
  queueChanged(projectId: string): boolean {
    const { wave } = this.deps
    const ours = (each: { projectId: string }): boolean => each.projectId === projectId
    try {
      const kept = wave?.held?.().find(ours)
      if (this.deps.behind?.(projectId) === 'message') {
        if (kept === undefined || kept.settled === true || !this.held.some((each) => ours(each) && each.nodeId === '')) return false
        wave?.settle?.(projectId)
        this.outrun.add(projectId)
        if (this.outrunTold.get(projectId) !== kept.at) this.deps.tell?.(projectId, `worfy: "continue ${kept.epic}" waits for the message in the queue: sending it takes the place of the continue, removing it lets the Epic go on`)
        this.outrunTold.set(projectId, kept.at)
        return false
      }
      if (!this.outrun.delete(projectId) || kept?.settled !== true) return false
      wave?.hold?.({ ...kept, settled: undefined })
      return true
```

- Что делает: пока в очереди ждёт чужое сообщение, Wave держится, а в файле помечена снятой. Сообщение убрали — пометка снята, и вызов отвечает `true`: Wave можно отправлять. Сообщение ушло — его `prompt` снимает Wave насовсем. Чат говорит об этом один раз на Wave.
- Почему здесь: у сообщения в очереди события `prompt` ещё нет, и раздел 4 о нём не знает. Снять Wave сразу нельзя: человек может передумать и убрать сообщение.
- Без него: ход идёт, человек пишет «Stop the Epic», паузу снимают до конца хода, и «continue <epic>» уходит вслед за его сообщением.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: worfy упал, пока сообщение ждало, а после старта человек его убрал: Epic сам не продолжится. Из двух ошибок выбрана безопасная.

## 6. Старая записка в удержанной очереди

Code: `src/main/agent/app-orchestrators.ts:630-635` · key lines: 633, 634

```ts
    behind: (projectId) => {
      const session = sharedOrchestrators().liveSession(projectId)
      const queue = session?.queuedMarks() ?? []
      if (queue.some((each) => !(each.held && stood.get(projectId)?.has(each.id) === true) && !carriesOn(projectId, each))) return 'message'
      return queue.some((each) => each.held) && (session?.state === 'busy' || session?.state === 'needs_permission') ? 'turn' : null
    },
```

- Что делает: сообщения, которые стояли удержанными, когда Update отпустил Wave (`stood`), её не держат. Если очередь удержана и идёт ход, Wave ждёт его конца.
- Почему здесь: только сборка приложения знает и очередь Session, и момент, когда Wave отпущена.
- Без него: записка, забытая после Interrupt, держит Epic молча, а «continue <epic>», посланное во время хода, ложится за ней в удержанную очередь.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сообщение, которое в тот момент ждало конца хода и не было удержано, Wave держит: оно уйдёт само, раньше Epic-а. С Interrupt проверено только на Claude.

## 7. Исключение: слово более нового Update

Code: `src/main/agent/app-orchestrators.ts:578-579` · key lines: 579

```ts
  const carriesOn = (projectId: string, { own, update }: PromptMarks): boolean =>
    own === true && (update === undefined || heldWaves(updateStateFile()).some((held) => held.projectId === projectId && held.version === update))
```

- Что делает: «Update <version> is ready: finish this Wave…» не мешает только Wave того же Update. Слово более нового её снимает.
- Почему здесь: это тоже сообщение worfy, но оно велит новую Wave не начинать, а «continue <epic>» велит начать. Версию несёт поле `update`: слово из списка Masking в тексте её больше не прячет.
- Без него: снятие паузы запускает новую Wave прямо перед перезапуском.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: не записаны.

## 8. Новая Wave не наследует отказ старой

Code: `src/main/agent/app-orchestrators.ts:754-759` · key lines: 756

```ts
      .then(async () => {
        // What it did before its Wave was let go is no reason to keep it from going on.
        ledElsewhere.delete(projectId)
        finishing.add(projectId)
        report(await continuity.goOn(projectId))
        // One held here before takes this one up; what held it may be older than this one.
```

- Что делает: Update отпустил Wave, и то, что человек делал раньше, её уже не держит. Сообщение, которое ещё ждёт в очереди, держит.
- Почему здесь: прежнее условие «если в Project-е ничего не ждёт» берегло `worked` для записи об оборванном ходе. Теперь у неё своё множество, и условие только теряло новую Wave.
- Без него: человек поработал на паузе, следующий Update отпустил Wave, и после снятия паузы не уходит ничего.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: не записаны.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/app-orchestrators-pause.test.ts test/contract/masking-unreadable.test.ts test/unit/agent-queue.test.ts --repeats 9`: exit 0. На упрощённой версии красные 10 test-ов, на базе 9.
- Mutant-ы: 18 в первом раунде и 22 (21 красный, один ничего не меняет) и 12 красных во втором раунде после review.
- 201 test-файлов вокруг изменённых модулей, typecheck, eslint изменённых файлов: exit 0.

## Проверить себя

### 1. Почему возвращённая очередь помечена `beside`, а не `own`?
Ответ: в ней сообщения человека, и пропасть они не должны, а `own` при выходе worfy не сохраняется. `beside` говорит только, что сейчас их отправляет worfy. Сообщение о ходе — слово самого worfy, оно `own`.
Строки: `src/main/agent/continuity.ts:299-300`

### 2. Orchestrator ждал Limits, его удержанную очередь вернули. Почему ожидание начинается снова?
Ответ: `worked` ставят только сообщение или ход. Удержанная очередь не отправляет ничего.
Строки: `src/main/agent/app-orchestrators.ts:601-613`

### 3. Человек написал сообщение во время хода, паузу сняли, потом он убрал его из очереди. Уйдёт ли «continue <epic>»?
Ответ: да, сразу после этого. Пока сообщение ждало, Wave держалась, а не снималась.
Строки: `src/main/agent/continuity.ts:614-629`

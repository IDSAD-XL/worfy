# Code story — worfy-polish 421: Autopilot: старый Subagent не держит Tickets новой Wave, а перезагрузка окна не оставляет агента ждать ответа

Kind: pr · Epic: worfy-polish · Ticket: 421 · PR: - · Language: ru

## 1. Что было не так

После перезапуска worfy смотрит, не оборвался ли у Subagent-а прерванной Wave внешний вызов, например `git push`. Он читал все файлы Subagent-ов этой Session,
и Subagent, оборванный за дни до Wave, держал её Tickets. Второй дефект: просьба `autopilot_start` слушала только закрытие окна, и после reload страницы агент ждал до 10 минут, а новая просьба отклонялась.

- Требование: [Что происходит](../issues/421-old-subagent-and-reloaded-confirm.md#что-происходит)

## 2. Считаются только Subagent-ы, писавшие во время Wave

Code: `src/main/autopilot/held-tickets.ts:132-138` · key lines: 135, 137

```ts
  const modifiedAt = deps.modifiedAt ?? modifiedAtOf
  const { startedAt } = cut
  const subagents = await subagentsBeside(deps, path, cut.session, async (file) => {
    if (startedAt === null) return true
    const modified = await modifiedAt(file)
    return modified === null || modified >= startedAt
  })
```

- Что делает: файл Subagent-а отбрасывается, если он дописан раньше начала Wave. Время файла или начало Wave неизвестно — файл остаётся.
- Почему здесь: ticket называет `held-tickets.ts` и просит взять `keep` у `subagentsBeside`, как `src/main/quit-grace.ts`. Ошибка в сторону осторожности тоже требование ticket-а.
- Без него: старый Subagent без Ticket-а держал бы все Tickets Wave, и Run не продолжал бы их сам.
- Требование: [Что делаем](../issues/421-old-subagent-and-reloaded-confirm.md#что-делаем)
- Риски и пробелы test-ов: решает время файла, а не время самого вызова. Старый файл, дописанный во время Wave, считается целиком, вместе со старым вызовом. Часы, переведённые назад во время Wave, не учтены.

## 3. Начало берётся у самой Wave

Code: `src/main/autopilot/run.ts:2880-2891` · key lines: 2882, 2891

```ts
    // The cut-off Wave's `wave-started` in the Epic the Run is on: the SDK session it went to, and when it began.
    const waveLine = cut.events.findLast(
      (event): event is Extract<JournalEvent, { kind: 'wave-started' }> => event.kind === 'wave-started' && event.epic === checkpoint.epic && event.wave === checkpoint.wave,
    )
    try {
      return await read({
        root,
        run: checkpoint.run,
        epic: checkpoint.epic,
        vendor: checkpoint.vendor,
        session: waveLine?.session ?? null,
        startedAt: waveLine === undefined ? null : Date.parse(waveLine.at),
```

- Что делает: находит в journal-е строку `wave-started` прерванной Wave и отдаёт её Session и её время.
- Почему здесь: ticket называет вызов `deps.heldTickets` в `run.ts` и требует считать от начала Wave, а не от последнего старта worfy.
- Без него: начало Wave было бы неизвестно, и считались бы все Subagent-ы, как раньше.
- Требование: [Что делаем](../issues/421-old-subagent-and-reloaded-confirm.md#что-делаем)
- Риски и пробелы test-ов: строка пишется сразу после отправки команды Wave. Настоящий Claude Code в test-ах не запускался.

## 4. Просьба кончается вместе со страницей

Code: `src/main/autopilot/chat-confirm.ts:216-225` · key lines: 221, 223, 224

```ts
  private follow(contents: AskWindow['webContents']): void {
    if (this.followed.has(contents)) return
    this.followed.add(contents)
    const { id } = contents
    const gone = (): void => {
      for (const ask of [...this.pending.values()]) if (ask.sender === id) ask.done('no-window')
    }
    onNewDocument(contents, gone)
    onPageGone(contents, gone)
  }
```

- Что делает: новый документ в окне или гибель renderer-а завершает все просьбы этого окна ответом `no-window`, как закрытие окна. Подписка на одно окно делается один раз.
- Почему здесь: ticket называет `WindowAsks.ask` и обе функции из `src/main/clients.ts`. Они не снимают своих listener-ов, поэтому окно запоминается в `followed`.
- Без него: агент ждал бы до 10 минут, а вторая просьба получала бы «already waits for the user to confirm it».
- Требование: [Что делаем](../issues/421-old-subagent-and-reloaded-confirm.md#что-делаем)
- Риски и пробелы test-ов: события страницы в test-ах подаёт заглушка, настоящего reload не было. Просьба к странице, которая ещё грузится, до неё не дойдёт, как и раньше.

## 5. Что сознательно не меняли

- Вызовы самого Orchestrator-а: они и раньше брались только из последнего хода.
- `src/main/quit-grace.ts`: его нет среди файлов ticket-а, поэтому чтение времени файла повторено в `held-tickets.ts`.

## 6. Как проверено

- До исправления случаи scan-а красные: exit 1.
- Новые test-ы с `--repeats 9`: exit 0. 67 test-файлов Autopilot, quit и соседних модулей: exit 0. `pnpm typecheck`, `pnpm lint`: exit 0.
- 10 mutant-ов, все красные.

## Проверить себя

### 1. Почему Subagent, у файла которого не прочиталось время, всё равно держит Ticket?

Ответ: лишняя остановка дешевле, чем повторить `git push`, о котором неизвестно, прошёл ли он.
Строки: `src/main/autopilot/held-tickets.ts:132-138`

### 2. worfy перезапустился дважды, а новой Wave между перезапусками не было. От какого времени считаются Subagent-ы?

Ответ: от начала прерванной Wave: берётся её `wave-started`, а не строка о продолжении Run-а.
Строки: `src/main/autopilot/run.ts:2880-2891`

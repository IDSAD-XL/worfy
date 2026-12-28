# Code story — worfy-polish 575: Update не срывается из-за вспомогательной команды, которая осталась от закрытого worfy

Kind: pr · Epic: worfy-polish · Ticket: 575 · PR: - · Language: ru

## 1. Что было не так

worfy закрылся ради Update-а, а `codex plugin list --json` из его копии повис. Предел этой команды держал сам worfy, поэтому завершить её стало некому.
Установщик ждал 120 секунд и отказал: человек остался на старой версии.

- Требование: [Что случилось](../issues/575-update-helper-left-behind.md#что-случилось)

## 2. Команда уходит вместе с worfy

Code: `src/main/harness/install.ts:671-672` · key lines: 671, 672

```ts
    const release = endOnExit(child)
    const kill = setTimeout(() => child.kill('SIGKILL'), timeout + KILL_AFTER_MS)
```

- Что делает: ставит команду установщика Harness-а на список, который worfy завершает при своём выходе. Второй строкой команда, которая не послушала SIGTERM на своём пределе, получает SIGKILL.
- Почему здесь: ticket называет `runTool` этого файла; так же поступили с командами первого запуска, «Add to claude.ai» и Codex app-server.
- Без него: команда, которая не отвечает, живёт после выхода worfy без всякого предела.
- Требование: [Что делаем](../issues/575-update-helper-left-behind.md#что-делаем)
- Риски и пробелы test-ов: при падении worfy или SIGKILL список не срабатывает. Команду упавшего worfy не завершает никто: Update ждёт её 120 секунд и называет в отказе.

## 3. Список умеет завершить и одиночный процесс

Code: `src/main/workflow/profile.ts:393-400` · key lines: 395, 397

```ts
export function killRunningHarnessScripts(): void {
  for (const child of runningScripts) {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) continue
    if (process.platform === 'win32') killTree(child)
    else if (!signalGroup(child.pid, 'SIGTERM')) child.kill('SIGTERM')
  }
  runningScripts.clear()
}
```

- Что делает: шлёт SIGTERM группе процессов, а если группы с этим номером нет, одному процессу. Процесс, который уже завершился, пропускает: его номер мог достаться другому.
- Почему здесь: ticket просит поставить новые команды на тот же список; скрипты Harness-а ведут свою группу, а `codex` и `claude` нет.
- Без него: сигнал группе не дошёл бы ни до одной новой команды.
- Требование: [Что делаем](../issues/575-update-helper-left-behind.md#что-делаем)
- Риски и пробелы test-ов: то, что script оставил после своего конца, при выходе worfy не завершается. На Windows test запускает CI.

## 4. Чьи это команды

Code: `scripts/install-stable.mjs:282-290` · key lines: 285, 289

```js
  for (const each of rows) {
    let at = each
    // A bounded walk, as in copyProcesses.
    for (let steps = 0; at !== undefined && at.pid !== worfy && at.program && steps <= rows.length; steps++) {
      const parent = parentIn(byPid, at)
      at = parent !== undefined && startedAfter(at, parent) ? parent : undefined
    }
    if (at?.pid === worfy && each.pid !== worfy && !each.main) commands.set(each.pid, each.started)
  }
```

- Что делает: пока worfy ещё работает, запоминает pid и время старта программ копии, от которых до worfy ведёт цепочка из одних программ копии.
- Почему здесь: ticket разрешает трогать только процесс, который принадлежал worfy; после выхода worfy родителя уже не узнать.
- Без него: `codex`, который человек оставил в Terminal-е worfy через `nohup`, выглядел бы такой же сиротой.
- Требование: [Что делаем](../issues/575-update-helper-left-behind.md#что-делаем)
- Риски и пробелы test-ов: команда, которая началась и осталась между двумя списками, не запомнена: её ждут и называют, как раньше.

## 5. Тот ли это процесс теперь

Code: `scripts/install-stable.mjs:319-321` · key lines: 320

```js
  return rows
    .filter((each) => each.program && !each.main && each.started !== null && commands.get(each.pid) === each.started && orphan(each))
    .map((each) => ({ pid: each.pid, line: each.line, tree: ownTree(each) }))
```

- Что делает: оставляет только те процессы, у которых прежние pid, время старта и программа внутри копии и которых больше никто не ведёт.
- Почему здесь: ticket требует сверять pid с временем старта и с путём внутри копии.
- Без него: сигнал получила бы чужая программа, которой система отдала тот же номер.
- Требование: [Что делаем](../issues/575-update-helper-left-behind.md#что-делаем)
- Риски и пробелы test-ов: время старта на macOS известно до секунды. Строки списка Windows проверены на записанном виде, не на настоящей системе.

## 6. Сигнал

Code: `scripts/install-stable.mjs:1216-1225` · key lines: 1218, 1220, 1225

```js
    for (const { pid } of leftBehind(platform, [...spellings], list, commands, spell)) {
      const before = asked.get(pid)
      if (before !== undefined && (before.hard || now() - before.at < LEFT_KILL_MS)) continue
      const hard = before !== undefined
      const found = leftBehind(platform, [...spellings], listing(platform), commands, spell).find((each) => each.pid === pid)
      if (found === undefined) continue
      asked.set(pid, { at: now(), hard })
      const name = `${describeProcess(found.line)}, a command worfy left behind,`
      try {
        end(platform, pid, { hard, tree: found.tree })
```

- Что делает: прямо перед каждым сигналом читает список процессов заново. Сначала мягкий сигнал, через 5 секунд жёсткий, и больше ни одного.
- Почему здесь: ticket задаёт 20 и 5 секунд и сверку перед каждым сигналом.
- Без него: между взглядом и сигналом номер мог бы перейти к другой программе.
- Требование: [Что делаем](../issues/575-update-helper-left-behind.md#что-делаем)
- Риски и пробелы test-ов: между свежим списком и сигналом остаётся доля секунды; полностью её не убрать.

## 7. Перезапуск, который worfy делает сам, дожидается чтения

Code: `src/main/update/restart.ts:535-541` · key lines: 538

```ts
  private async harnessRead(flight: Flight, generation: number): Promise<void> {
    const works = this.options.harnessWorks ?? harnessWorks
    const deadline = Date.now() + HARNESS_LIMIT_MS
    while (flight.untilIdle && this.inFlight === flight && !this.quittingNow && generation === this.generation && Date.now() < deadline && works()) {
      await new Promise((resolve) => setTimeout(resolve, HARNESS_LOOK_MS))
    }
  }
```

- Что делает: «Restart when idle» и перезапуск на границе Wave ждут, пока Harness читается или ставится, но не дольше 120 секунд. «Restart now» и «Roll back» не ждут, даже нажатые во время ожидания.
- Почему здесь: ticket называет чтение работой, но с пределом. Ожидание стоит в перезапуске, а не в признаке «ничего не работает», чтобы кнопки не менялись при каждом чтении.
- Без него: свежий worfy обрывал бы своё же чтение, как в случае из ticket-а.
- Требование: [Что делаем](../issues/575-update-helper-left-behind.md#что-делаем)
- Риски и пробелы test-ов: настоящий перезапуск не запускался, замена и выход в test-ах подставные.

## 8. Что сознательно не меняли

- Программа, открытая в terminal-е, и worfy, открытый руками, получают прежний отказ и не завершаются.
- Script копии под системным node или shell не завершается: это может быть идущий merge или gate.
- Session-ы Claude Code на список не поставлены: их закрывает сам выход, а оставшийся процесс вне Windows завершает Agent SDK. На Windows зависший остаётся установщику.
- Файла с pid-ами нет: команду от упавшего worfy следующий worfy не знает.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на test-ах, которые называют изменённые файлы: exit code 0. Новые test-ы ещё с `--repeats 9`: exit code 0.
- Типы и eslint: exit code 0.
- Новые правила сломаны по одному: выход без списка, время старта, программа, родитель, свежий список, предел ожидания, «Restart now» без ожидания. Все mutant-ы красные.
- Не запускались: настоящий Update, e2e, Windows.

## Проверить себя

### 1. Почему недостаточно того, что worfy завершает свои команды сам?
Ответ: при выходе worfy успевает послать только SIGTERM. Команду, которая его не слушает, завершает установщик, потому что видел её под этим worfy.
Строки: `scripts/install-stable.mjs:1216-1225`

### 2. Почему установщик запоминает команды, пока worfy ещё работает?
Ответ: после выхода worfy родителя сироты уже не узнать, и команда worfy выглядит так же, как программа, которую человек оставил через `nohup`.
Строки: `scripts/install-stable.mjs:282-290`

### 3. Что будет, если чтение Harness-а повисло на границе Wave?
Ответ: worfy подождёт не дольше 120 секунд и всё равно перезапустится. Команду завершит его выход, а если не он, то установщик.
Строки: `src/main/update/restart.ts:535-541`

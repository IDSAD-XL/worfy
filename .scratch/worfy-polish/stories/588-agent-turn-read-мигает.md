# Code story — worfy-polish 588: Test «pushes the turn again as its files grow» не мигает

Kind: pr · Epic: worfy-polish · Ticket: 588 · PR: - · Language: ru

## 1. Что было не так

Два test-файла изредка краснели без ошибки в worfy: оба давали настоящей работе (чтению файлов, запуску процесса) фиксированное время и шли дальше, даже если она не закончилась.

- Требование: [Что случилось](../issues/588-agent-turn-read-мигает.md#что-случилось)

## 2. Часы стоят, пока идёт чтение

Code: `test/contract/agent-turn-read.test.ts:333-345` · key lines: 335, 343

```ts
  own.read = (...args) => {
    const under = read(...args)
    reads.add(under)
    void under.then(() => reads.delete(under))
    return under
  }
  return push
}
/** Waits until the reads a timer set going have ended, however long the files take, and what they sent is out. */
async function settled(): Promise<void> {
  while (reads.size > 0) await Promise.all(reads)
  await new Promise((done) => setImmediate(done))
}
```

- Что делает: запоминает каждое чтение scheduler-а, и подставные часы ждут конца всех чтений, прежде чем идти дальше.
- Почему здесь: ticket просит ждать состояния на подставных часах; тот же приём уже есть в `test/contract/push-channels.test.ts`.
- Без него: последнее чтение дольше 10 мс не успевает до конца test-а, и в последнем push-е 30 вызовов вместо 40.
- Требование: [Что делаем](../issues/588-agent-turn-read-мигает.md#что-делаем)
- Риски и пробелы test-ов: подменяется закрытый метод `read`; если его переименуют, test упадёт сразу. Изменение, пришедшее во время чтения, здесь не проверяется.

## 3. Команда ждёт, пока фоновый процесс назвал себя

Code: `test/contract/terminal-snippet.test.ts:540-545` · key lines: 542

```ts
  const leaves = (script: string): string => {
    const said = join(mkdtempSync(join(home, 'said-')), 'pid')
    return `sh -c '${script}; : > "$0"; sleep 30' '${said}' & until [ -e '${said}' ]; do sleep 0.02; done`
  }
  // `sleep` goes with the first signal; the other takes the kill.
  const left = (): string => `sleep 30 & echo one=$!; ${leaves('trap "" HUP INT TERM; echo two=$$')}`
```

- Что делает: фоновый `sh` печатает pid и создаёт файл; команда кончается только после появления файла.
- Почему здесь: `LEFT` с его `sleep 0.5` назван в ticket-е.
- Без него: shell выходит раньше, worfy завершает его группу процессов, и `two=` не печатается никогда.
- Требование: [Что делаем](../issues/588-agent-turn-read-мигает.md#что-делаем)
- Риски и пробелы test-ов: на Windows эти test-ы не идут, как и раньше.

## 4. zsh не понижает приоритет фонового процесса

Code: `test/contract/terminal-snippet.test.ts:502-503` · key lines: 503

```ts
    // zsh gives what it runs in the background a lower priority: on a loaded machine it did not get to its first line in 20 s.
    writeFileSync(join(dir, '.zshrc'), `unsetopt bg_nice\n${zshrc}`)
```

- Что делает: выключает `bg_nice` в `.zshrc`, который test даёт своему zsh.
- Почему здесь: причина найдена при повторах под нагрузкой; она записана в итоге ticket-а.
- Без него: на перегруженной машине `sh` не доходит до первой команды за предел ожидания.
- Требование: [Готово, когда](../issues/588-agent-turn-read-мигает.md#готово-когда)
- Риски и пробелы test-ов: zsh человека работает с `bg_nice`, если он его не выключил; на завершение процессов приоритет не влияет.

## 5. Что сознательно не меняли

- Код worfy: чтение и push изменений, завершение остатков run-а. Test-ы краснеют, если их сломать.
- Пределы ожидания: ни один не увеличен.

## 6. Как проверено

- Оба файла с `--repeats 9 --retry 0`, по три vitest-а рядом: exit code 0 во всех шести run-ах.
- Прежние test-ы с замедленным чтением и с замедленным `sh`: красные 3 из 3; новые 0 из 3.
- Не запускались: gate fast, e2e.

## Проверить себя

### 1. Почему нельзя просто ждать дольше 10 мс?
Ответ: чтение настоящее, и его длительность зависит от нагрузки. Любой срок однажды окажется мал; ожидание самих чтений от скорости машины не зависит.
Строки: `test/contract/agent-turn-read.test.ts:333-345`

### 2. Почему файл создаётся после `echo`, а не до него?
Ответ: появление файла разрешает shell-у выйти. Созданный раньше, он позволил бы worfy завершить процесс до того, как тот напечатал pid.
Строки: `test/contract/terminal-snippet.test.ts:540-545`

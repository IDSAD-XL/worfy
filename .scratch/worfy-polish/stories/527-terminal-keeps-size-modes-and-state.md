# Code story — worfy-polish 527: Terminal сохраняет размер, режимы программы и честное состояние

Kind: pr · Epic: worfy-polish · Ticket: 527 · PR: - · Language: ru

## 1. Что было не так

Restart в focus mode давал shell-у размер маленького Node-а под плиткой. Редактор, который напечатал больше 256 KB, после
ухода Node-а с экрана рисовался на обычном экране, без мыши и без bracketed paste. Завершившийся shell мог остаться
`running`. Вставка длиннее 1 000 000 символов пропадала молча.

- Требование: [Что делаем](../issues/527-terminal-keeps-size-modes-and-state.md#что-делаем)

## 2. Место view не зависит от того, какой shell он показывает

Code: `src/renderer/canvas/nodes/TerminalNode.tsx:277-283` · key lines: 279, 282

```tsx
  // This view among those of the shell (terminal-views.ts): one for as long as the Node is mounted, whatever shell it
  // opens meanwhile. The effect below, which opens the shell, says what it does.
  const place = useRef<ShellView>({ takeSize: () => undefined, size: () => SIZE_BEFORE_LAYOUT })
  useEffect(() => {
    if (projectId === undefined) return
    return addView(`${projectId} ${id}`, place.current)
  }, [projectId, id])
```

- Что делает: регистрирует view один раз, пока Node на экране. Restart запускает заново другой effect, тот, что открывает
  shell, и порядка view не трогает.
- Почему здесь: раньше регистрация стояла в effect-е открытия. После Restart оба view регистрировались снова, и последним
  оказывался тот, чей effect запустился позже, а не плитка.
- Без него: Restart в плитке дал бы shell-у размер Node-а на Canvas.
- Требование: [Что делаем, п. 1](../issues/527-terminal-keeps-size-modes-and-state.md#что-делаем)
- Риски и пробелы test-ов: test проверяет настоящий registry main с pty-заместителем и xterm.js-заместителем; в настоящем
  окне не проверено.

## 3. Shell открывается сразу в размере того view, который его задаёт

Code: `src/renderer/canvas/nodes/TerminalNode.tsx:460-464` · key lines: 461

```tsx
    // The size of the pty after this open: that of the view that sets it, which may be another one of this window.
    const size = lastView(key)?.size() ?? SIZE_BEFORE_LAYOUT
    // The first run of the effect attaches, or shows a shell that already exited; a run started by
    // Restart asks main for a new shell.
    void invoke('terminal.open', { ...ref, ...size, restart: run.restart }).then((result) => {
```

- Что делает: берёт размер у view, смонтированного последним, даже если открывает shell другой view этого окна.
- Почему здесь: main применяет размер любого открытия от окна, которому принадлежит размер, и не различает view внутри него.
- Без него: второе открытие от Node-а на Canvas отняло бы размер у плитки сразу после первого.
- Требование: [Что делаем, п. 1](../issues/527-terminal-keeps-size-modes-and-state.md#что-делаем)
- Риски и пробелы test-ов: два view открываются в одном commit-е React, и тот, чей терминал уже разобран, отвечает
  последним известным размером; это держит test про Restart на другом экране.

## 4. Выход сверяется с pid ответа

Code: `src/renderer/canvas/nodes/TerminalNode.tsx:472-477` · key lines: 473, 477

```tsx
      // The shell of the answer was restarted since: the one that runs now is opened.
      if (startedMeanwhile !== null && startedMeanwhile !== pid) {
        setRun((current) => ({ count: current.count + 1, restart: false }))
        return
      }
      const exitCode = result.value.exited?.exitCode ?? exitsMeanwhile.get(pid)
```

- Что делает: события, пришедшие раньше ответа, запоминаются с pid. Выход shell-а из ответа показывает `exit N` и Restart,
  выход предыдущего ничего не меняет, а более новый shell открывается заново.
- Почему здесь: только ответ называет shell, который открыл view; до него сравнивать не с чем.
- Без него: Terminal Linked machine остался бы `running` с мёртвым shell-ом.
- Требование: [Что делаем, п. 3](../issues/527-terminal-keeps-size-modes-and-state.md#что-делаем)
- Риски и пробелы test-ов: сборка без pid в `terminal.exit` ведёт себя по-старому, это отдельный test. Настоящая Linked
  machine не проверена.

## 5. Отброшенный вывод читается один раз

Code: `src/main/terminal/replay-buffer.ts:121-137` · key lines: 123, 136

```ts
  private dropFirst(count: number): void {
    const first = this.chunks[0] ?? ''
    this.dropped.read(count >= first.length ? first : first.slice(0, count))
    this.removeFirst(count)
  }

  private removeFirst(count: number): void {
    const first = this.chunks[0] ?? ''
    if (count >= first.length) this.chunks.shift()
    else this.chunks[0] = first.slice(count)
    this.kept -= Math.min(count, first.length)
  }

  /** What a new view writes to stand where a live one does: the modes set before the kept output, then that output. */
  replay(): string {
    return this.dropped.restore() + this.text()
  }
```

- Что делает: то, что выходит за 256 KB, проходит через `TerminalModes` и забывается; остаются только режимы. Replay
  начинается с последовательностей, которые их ставят.
- Почему здесь: в main, а не в view, потому что отброшенную часть видит только main. Префикс внутри `replay`, поэтому поле
  в протоколе не нужно, и старая сборка на другой Machine получает правку тоже.
- Без него: новый view большого вывода не знал бы об alternate screen, мыши и bracketed paste.
- Требование: [Что делаем, п. 2](../issues/527-terminal-keeps-size-modes-and-state.md#что-делаем)
- Риски и пробелы test-ов: цвета, набор символов и область прокрутки в месте отреза не восстанавливаются, это записано в
  комментарии `shortcut:`.

## 6. Последовательность, разрезанная между порциями

Code: `src/main/terminal/terminal-modes.ts:177-196` · key lines: 186, 194

```ts
  private readCsi(text: string, start: number): number {
    for (let at = start; at < text.length; at++) {
      const code = text.charCodeAt(at)
      if (isAbort(code)) this.state = afterAbort(code)
      else if (code < 0x40 || code === 0x7f) continue
      else {
        // h, l, p and q: no other CSI changes a mode.
        if (code === 0x68 || code === 0x6c || code === 0x70 || code === 0x71) {
          if (this.csi === '') this.apply(text, start, at, code)
          else this.apply(this.csi + text.slice(start, at), 0, this.csi.length + at - start, code)
        }
        this.state = 'ground'
      }
      this.csi = ''
      return at + 1
    }
    // One character past the limit is enough to know that it is too long.
    if (this.csi.length <= CSI_LIMIT) this.csi += text.slice(start, start + CSI_LIMIT + 1)
    return text.length
  }
```

- Что делает: читает CSI на месте, без копии. Копия появляется, только если последовательность оборвалась на конце порции, и
  не растёт больше предела.
- Почему здесь: pty режет вывод где угодно, а через этот код проходит весь вывод Terminal-а.
- Без него: режим, разрезанный пополам, терялся бы, а бесконечная последовательность копилась бы в памяти.
- Требование: [Что делаем, п. 2](../issues/527-terminal-keeps-size-modes-and-state.md#что-делаем)
- Риски и пробелы test-ов: последовательность, начатая символом U+009B, не читается, хотя xterm.js её понимает.

## 7. Длинная вставка идёт частями

Code: `src/shared/ipc/terminal.ts:129-140` · key lines: 135

```ts
export function inputPieces(data: string): string[] {
  const pieces: string[] = []
  for (let start = 0; start < data.length; ) {
    let end = start + TERMINAL_INPUT_LIMIT
    // The first half of a surrogate pair goes with its second half: alone, it reaches the shell as another character.
    const last = data.charCodeAt(end - 1)
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end--
    pieces.push(data.slice(start, end))
    start = end
  }
  return pieces
}
```

- Что делает: режет ввод на части, которые принимает один вызов; пара surrogate остаётся целой.
- Почему здесь: предел живёт в схеме канала, и Terminal со Snippet terminal-ом берут его из одного места.
- Без него: main отказал бы всей вставке, и никто бы этого не увидел.
- Требование: [Что делаем, п. 4](../issues/527-terminal-keeps-size-modes-and-state.md#что-делаем)
- Риски и пробелы test-ов: части уходят сразу, без ожидания ответа, чтобы Enter после вставки остался после неё. Как
  настоящий shell переваривает мегабайты ввода, не проверено.

## 8. Test: случайный вывод против xterm.js

Code: `test/unit/terminal-modes.test.ts:192-209` · key lines: 193, 207

```ts
  it('random output longer than main keeps: a view of what is kept ends in the state of the live one', async () => {
    const next = random(1527)
    for (let round = 0; round < 20; round++) {
      const live = newView()
      const buffer = new ReplayBuffer(SIZE)
      const print = async (data: string) => {
        buffer.push(data)
        await parsed(live, data)
      }
      const output = known(randomOutput(next, 300))
      for (let at = 0; at < output.length; at += 37) await print(output.slice(at, at + 37))
      // An end for a sequence the random part leaves open; what is kept then begins anywhere in that part.
      await print(`\x18${'x'.repeat(REPLAY_LIMIT - 1 - next(output.length))}`)
      const view = newView()
      await new Promise<void>((resolve) => writeReplay(view, { replay: buffer.replay(), end: buffer.end, sizes: buffer.sizes() }, resolve))
      expect(stateOf(view), `round ${round}, cut after ${JSON.stringify(output.slice(0, buffer.end - buffer.text().length).slice(-40))}`).toEqual(stateOf(live))
    }
  })
```

- Что делает: печатает случайные последовательности с постоянным seed в живой терминал и в буфер, а потом сравнивает живой
  терминал с новым, который получил только replay.
- Почему здесь: образец — сам xterm.js, а не список ожиданий, поэтому его особенности при сбросе проверяются тоже.
- Без него: неверное правило сброса заметил бы только человек с испорченным экраном.
- Требование: [Готово, когда](../issues/527-terminal-keeps-size-modes-and-state.md#готово-когда)
- Риски и пробелы test-ов: сравниваются режимы, а не содержимое экрана.

## 9. Что сознательно не меняли

Ctrl+V в Git Bash на Windows по-прежнему доходит до bash: так описано в docs, и это вопрос владельцу. `codex login` при одном
встроенном Codex не исправлен: правка нужна в `src/main/ipc/vendors.ts`. Оба случая записаны в «Итог» Ticket-а.

## 10. Как проверено

Каждая правка возвращена к прежнему поведению отдельно, всего 19 мутаций: test-ы красные на каждой. Test-ы Terminal-а, unit и
contract с настоящим pty, прошли, `types.sh` и eslint по изменённым файлам — exit 0, `check-feature-docs` — exit 0. Настоящее
окно, Windows и e2e не запускались.

## Проверить себя

1. Почему Node на Canvas при Restart не отнимает размер у плитки, хотя тоже открывает shell?
   - Ответ: он открывает его в размере view, смонтированного последним, а это плитка.
   - Строки: `src/renderer/canvas/nodes/TerminalNode.tsx:460-464`
2. Программа поставила bracketed paste и напечатала 300 KB. Откуда новый view о нём узнает?
   - Ответ: main прочитал режим, когда отбрасывал начало вывода, и ставит его первым в replay.
   - Строки: `src/main/terminal/replay-buffer.ts:121-137`
3. Что покажет view, если до ответа пришёл выход предыдущего shell-а?
   - Ответ: `running`: pid выхода не совпадает с pid ответа.
   - Строки: `src/renderer/canvas/nodes/TerminalNode.tsx:472-477`

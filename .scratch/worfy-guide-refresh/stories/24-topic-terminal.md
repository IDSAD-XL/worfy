# Code story — worfy-guide-refresh 24: Topic Terminal: Snippet terminals и закрытие на Windows

Kind: pr · Epic: worfy-guide-refresh · Ticket: 24 · PR: - · Language: ru

## 1. Что было не так

Topic `terminal` в Guide сверен со страницей `docs/features/terminal.md` на `d2ca34cf`. После этого у страницы было ещё
четыре commit-а. Шаг 2 схемы говорил только «Closing the Node ends the shell». На Windows закрытие завершает и все
процессы под shell-ом, без вопроса, и несохранённое в них теряется. Snippet terminals Topic не знал вовсе. Это Run на
блоке команды в чате Session-а: такой Run запускает текст блока в отдельном shell.

- Требование: [Что происходит](../issues/24-topic-terminal.md#что-происходит)

## 2. Scene: второй вход в shell — чат Session-а и Snippet terminal

Code: `src/renderer/guide/topics/terminal/spec.ts:25-28` · key lines: 26, 27, 28

```ts
    // Not on the Canvas either: a Session's chat, and the Snippet terminal under its command block,
    // the second way into a shell. It is a shell of its own, so no Edge joins it to the Node's shell.
    { id: 'chat', x: 76, y: 380, group: 'agents', topic: 'sessions', page: 'docs/features/sessions.md' },
    { id: 'snippet', x: 76, y: 480, group: 'tools' },
```

- Что делает: ставит под рамкой Canvas, вне её, блок «Session chat» и под ним «Snippet terminal». Связь «Run» идёт из
  чата в Snippet terminal (`spec.ts:45`), а шестой шаг проигрывателя подсвечивает оба блока (`spec.ts:53`). Чат ведёт в
  Topic `sessions`.
- Почему здесь: тикет называет папку `src/renderer/guide/topics/terminal/` и просит в Scene «блок команды чата →
  Snippet terminal». Линии от Snippet terminal к блоку Shell нет: страница говорит, что Snippet terminal запускает
  свой shell, который выполняет блок и выходит (`terminal.md:177-178`). Такая линия читалась бы как общий shell с
  Node-ом. Места блоков выбраны так, чтобы кривая Fix от Node-а к Terminal AI проходила выше чата.
- Без него: в простом уровне нет второго пути в shell, и находка `terminal-H1` не закрыта.
- Требование: [Что делаем](../issues/24-topic-terminal.md#что-делаем)
- Риски и пробелы test-ов: раскладку схемы не проверяет ни один test Guide. Её проверил временный скрипт вне commit-а:
  кривые не проходят через чужие блоки, подписи горящих связей не перекрываются ни на одном шаге и ни при одном
  наведении, EN и RU.

## 3. Шаги 2 и 6: как закрытие завершает shell и что делает Run

Code: `src/renderer/guide/topics/terminal/en.json:41-45` · key lines: 41, 45

```json
      "step2": "The shell keeps running when the Node scrolls out of sight or the window reloads, and the next view redraws its last output. Closing the Node ends the shell: on macOS with SIGHUP to its process group, and SIGKILL a second later if it is still there. On Windows the processes under the shell end too, at once and without a question, so what they had not saved is lost.",
      "step3": "Other windows, and a Linked machine with write access, show the same shell and may type in it. The screen that typed or clicked last sets its size.",
      "step4": "In a zsh Terminal, Terminal AI shows grey text after the cursor, from your history or from Claude. → takes it; Enter stays with you.",
      "step5": "After a failed command, Fix in the Node's header asks Claude for a corrected command and puts it into the line. Near the Limits, the automatic grey text pauses until the window resets; Fix stops only when the Limits refuse.",
      "step6": "Run on a command block in a Session's chat starts a Snippet terminal under the block. Its own shell runs the block's text in the Session's folder and exits. It has no Terminal AI and stays until Close or the end of worfy; a Session has at most five."
```

- Что делает: шаг 2 называет оба способа закрытия. На macOS это SIGHUP группе процессов и SIGKILL через секунду. На
  Windows вместе с shell-ом сразу завершаются процессы под ним, без вопроса. Шаг 6 говорит, где выполняется блок, чего в
  Snippet terminal нет, сколько он живёт и что у Session-а их не больше пяти. В `ru.json` те же строки.
- Почему здесь: шаг 2 — находка `terminal-S1` (`terminal.md:126-132`, `:144-145`), шаг 6 — `terminal-H1`
  (`terminal.md:177-188`, `sessions.md:255-271`).
- Без него: Guide обещает, что закрытие завершает только shell, а на Windows теряется несохранённая работа в программах
  под ним.
- Требование: [Что делаем](../issues/24-topic-terminal.md#что-делаем)
- Риски и пробелы test-ов: test-ы Guide проверяют только, что строка есть в обоих языках. Смысл сверен со страницей
  руками, таблица источников — в Итоге тикета.

## 4. Under the hood: путь, где окно передаёт текст

Code: `src/renderer/guide/topics/terminal/en.json:94-94` · key lines: 94

```json
      "Run on a command block is the one path where the window gives text to run: the Session, the block and its text, still no folder and no shell. main finds the Session's folder itself and refuses a Session it does not know. The text reaches the shell in WORFY_RUN_COMMAND, so nothing quotes it on its way; there is no shell integration and no Terminal AI in it. main is the one subscriber, so the terminal outlives every view; Close, the removal of its Project and the end of worfy end it.",
```

- Что делает: объясняет единственное исключение из правила «renderer не называет ни папку, ни программу». Говорит, кто
  находит папку, как текст попадает в shell и что завершает Snippet terminal. Предел пять — отдельная строка limits
  (`en.json:109`), файлы `src/main/terminal/snippets.ts` и `src/renderer/session/SnippetTerminal.tsx` — в таблице и в
  `topic.json`.
- Почему здесь: тикет перечисляет это в пункте 2 «Что делаем». Источник — `terminal.md:85-89` и `:177-188`.
- Без него: первое предложение Under the hood («never a folder or a program») противоречит странице для Snippet terminals.
- Требование: [Что делаем](../issues/24-topic-terminal.md#что-делаем)
- Риски и пробелы test-ов: `test/unit/guide-content.test.tsx` требует, чтобы файлы таблицы совпадали с `topic.json`. Без
  `SnippetTerminal.tsx` в `topic.json` он был красным. Смысл абзаца не проверяет ни один test.

## 5. Flow: SnippetTerminals над общим registry

Code: `src/renderer/guide/topics/terminal/spec.ts:81-84` · key lines: 82, 83, 84

```ts
    // A Snippet terminal: the window sends the block's text, main sends the output back.
    { from: 'snippetView', to: 'snippets', label: 'snippetRun', fromShift: -12, toShift: -12 },
    { from: 'snippets', to: 'snippetView', label: 'snippetOutput', fromShift: 12, toShift: 12 },
    { from: 'snippets', to: 'registry', label: 'opensRun', fromSide: 'bottom', toSide: 'top', fromShift: -40, toShift: -40 },
```

- Что делает: на схеме данных Snippet terminal в renderer шлёт текст по `terminal.snippet.run` в `SnippetTerminals`.
  Тот открывает shell в том же `TerminalRegistry` и возвращает вывод по `terminal.snippet.output`. `SnippetTerminals` стоит
  в колонке main, над registry; связь «posts» к headless-экрану выходит из правой стороны registry (`spec.ts:93`).
- Почему здесь: тикет просит менять Flow, если меняется поток. Источник: `terminal.md:177-187`, каналы
  `src/shared/ipc/terminal.ts:192`, `:221`.
- Без него: в Under the hood не видно, что Snippet terminals живут в том же registry, а подписчик у них — main.
- Требование: [Что делаем](../issues/24-topic-terminal.md#что-делаем)
- Риски и пробелы test-ов: связи registry → SnippetTerminals для вывода нет. Его две подписи на одном коротком отрезке
  наложились бы на «opens, with the text». То, что подписчик — main, говорит подпись блока.

## 6. Что сознательно не меняли

- `terminal-L1` (low: Terminal AI на Haiku 5.5) — необязательная находка.
- Реестр `src/shared/guide/registry.ts`, `content.ts`, `scene-colours.ts` — общие файлы, их правят другие тикеты (spec,
  решение 5).
- `sessions.md` не стал источником в `topic.json`: страницу покрывает Topic `sessions`, иначе `terminal` отставал бы
  при каждой её правке.

## 7. Как проверено

- `node scripts/vitest-electron.mjs` на десяти guide test-файлах и `test/unit/map-of-worfy-svg.test.tsx` — exit 0,
  207 test-ов.
- `node scripts/guide-lag.mjs` — exit 0, строки `terminal` нет.
- `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутант: без `snippetNote` в `ru.json` `test/unit/guide-content.test.tsx` красный, после возврата зелёный.

## Проверить себя

1. Почему Snippet terminal на Scene не соединён линией с блоком Shell?
   Ответ: у него свой shell, не shell Node-а; линия сказала бы, что shell общий.
   Строки: `src/renderer/guide/topics/terminal/spec.ts:25-26`
2. Что именно окно передаёт в main при Run на блоке команды и чего не передаёт?
   Ответ: Session, блок и текст; папку main находит сам, shell окно тоже не называет.
   Строки: `src/renderer/guide/topics/terminal/en.json:94-94`
3. Почему связь «posts» на Flow выходит из правой стороны registry, а не из верхней кромки?
   Ответ: над registry теперь стоит SnippetTerminals; из верхней кромки кривая прошла бы через этот блок.
   Строки: `src/renderer/guide/topics/terminal/spec.ts:90-93`

# Code story — worfy-polish 280: Test-ы и eval-ы не зависят от того, запущены ли они из worfy

Kind: pr · Epic: worfy-polish · Ticket: 280 · PR: - · Language: ru

## 1. Что было не так

Eval, запущенный из worfy, получал три его переменные, поиск новых имён не видел `??=`, один test читал картинку сразу после
chip-а, а два install test-а копировали папку `evals`, которой в сборке нет.

- Требование: [Что происходит](../issues/280-test-ы-и-eval-ы-не-зависят-от-окружения-worfy.md#что-происходит)

## 2. Ещё три имени

Code: `scripts/eval-run-env.mjs:82-86` · key lines: 83, 84, 85

```js
  'WORFY_MCP_TOKEN',
  'WORFY_ASSIST_SOCKET',
  'WORFY_ASSIST_TOKEN',
  'GIT_CONFIG_PARAMETERS',
]
```

- Что делает: `cleanEnv` убирает из окружения eval-а адрес и token Terminal AI и git config run-а Autopilot-а.
- Почему здесь: ticket называет `scripts/eval-harness.mjs`, а он берёт окружение из `cleanEnv` этого файла; список общий для всех eval-ов.
- Без него: git внутри eval-а отказывался бы от bare repository: у run-а Autopilot-а стоит `safe.bareRepository=explicit`.
- Требование: [Готово, когда](../issues/280-test-ы-и-eval-ы-не-зависят-от-окружения-worfy.md#готово-когда)
- Риски и пробелы test-ов: имена проверены на `cleanEnv`, не на настоящем run-е. `GIT_NO_LAZY_FETCH`, который приходит с той же парой, остался.

## 3. Любое присваивание

Code: `test/contract/eval-session-variables.test.ts:39-40` · key lines: 40

```ts
  const assigned = (node: ts.Node): boolean =>
    ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
```

- Что делает: считает присваиванием весь ряд операторов TypeScript, в том числе `??=` и `||=`.
- Почему здесь: ticket просит поиск этого test-а видеть и эти два.
- Без него: новая переменная, записанная через `??=`, прошла бы мимо списка.
- Требование: [Готово, когда](../issues/280-test-ы-и-eval-ы-не-зависят-от-окружения-worfy.md#готово-когда)
- Риски и пробелы test-ов: имя, собранное во время работы, поиск не видит, как и раньше.

## 4. Ждём картинку

Code: `test/unit/session-node-drop.test.tsx:263-264` · key lines: 264

```ts
      // The picture comes a render after its chip, once its URL is made.
      await vi.waitFor(() => expect(image?.querySelector('img')?.getAttribute('src')).toBe('blob:node/1'))
```

- Что делает: ждёт `src` картинки, а не читает его сразу после chip-а.
- Почему здесь: URL картинки делает effect после первого показа chip-а; ticket называет этот test.
- Без него: под нагрузкой test читал chip до картинки.
- Требование: [Готово, когда](../issues/280-test-ы-и-eval-ы-не-зависят-от-окружения-worfy.md#готово-когда)
- Риски и пробелы test-ов: с картинкой, задержанной на 60 мс, старый test красный, новый зелёный; без картинки новый красный.

## 5. Копия как у сборки

Code: `test/contract/harness-install.test.ts:101-101` · key lines: 101

```ts
      return !path.endsWith(`${sep}.DS_Store`) && !HARNESS_NOT_BUNDLED.some((dir) => inside === dir || inside.startsWith(`${dir}${sep}`))
```

- Что делает: не копирует ничего из `HARNESS_NOT_BUNDLED`.
- Почему здесь: ticket называет оба install test-а; список берётся из `electron.vite.config.ts`, где его применяет сборка.
- Без него: каждый test копировал бы 3.2 MB `evals` по нескольку раз.
- Требование: [Готово, когда](../issues/280-test-ы-и-eval-ы-не-зависят-от-окружения-worfy.md#готово-когда)
- Риски и пробелы test-ов: содержимое копии test-ы сверяют между собой, не с настоящей сборкой.

## 6. Что сознательно не меняли

- `test/contract/status-by-app-env.test.ts`: он уже зелёный с `WORFY_STATUS_BY_APP=1`, это исправил PR #3237.

## 7. Как проверено

- Четыре затронутых файла с `--repeats 9` и оба install test-а — exit 0; mutant на каждое имя и на `??=` красный.
- Gate fast не запускался: полный прогон делает CI.

## Проверить себя

1. Почему три имени добавлены в `eval-run-env.mjs`, а не в `eval-harness.mjs`?
   - Ответ: окружение всех eval-ов строит один `cleanEnv`, и список переменных у него один.
   - Строки: `scripts/eval-run-env.mjs:82-86`
2. Chip уже на экране, а картинки нет. Это ошибка?
   - Ответ: нет: URL появляется в следующем показе, поэтому test ждёт сам `src`.
   - Строки: `test/unit/session-node-drop.test.tsx:263-264`

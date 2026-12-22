# Code story — audit-2026-12-21 25: Guards судят Monitor как shell; Product Session не создаёт и не удаляет worktree

Kind: pr · Epic: audit-2026-12-21 · Ticket: 25 · PR: - · Language: ru

## 1. Что было не так

Инструмент Monitor запускает shell-команду из поля `command`, но guard-ы его не судили: `git commit` через Monitor
проходил в Product Session, `git push` — в scheduled run-е. Product Session могла также создать или удалить worktree
инструментами Claude Code, без всякой команды.

- Требование: [Что происходит](../issues/25-product-guard-и-push-guard-судят-monitor-как-shell.md#что-происходит)

## 2. Monitor в общей таблице — shell

Code: `src/main/agent/tool-targets.ts:36-38` · key lines: 38

```ts
  // The SDK's types do not say which shell runs a Monitor's command on Windows: it is read as Bash there too. A Monitor
  // may watch a WebSocket (`ws`) instead, and then has no command.
  ['Monitor', { fields: new Set([...SHELL_FIELDS, 'timeout_ms']), guardedAs: 'bash' }],
```

- Что делает: все три guard-а читают `command` Monitor-а как команду Bash.
- Почему здесь: ticket просит внести Monitor в общий модуль таблиц, если worfy-polish 261 его уже завёл.
- Без него: Monitor с `git commit`, `git push` или записью в папку памяти проходит.
- Требование: [Что делаем](../issues/25-product-guard-и-push-guard-судят-monitor-как-shell.md#что-делаем)
- Риски и пробелы test-ов: каким shell-ом Monitor работает на Windows, типы SDK не говорят; там команда тоже читается
  как Bash, и путь с `\` (`C:\tools\git.exe push`) guard не узнает.

## 3. Product guard: Monitor без команды, worktree и isolation

Code: `src/main/agent/product-guard.ts:171-180` · key lines: 175, 177, 179

```ts
    const shell = guardedShell(tool)
    if (shell !== undefined) {
      const command = fieldOf(input, 'command')
      // A Monitor of a WebSocket (`ws`) runs no command.
      return tool === 'Monitor' && command === undefined ? ALLOW : shellDecision(command, shell)
    }
    if (tool === 'EnterWorktree' || tool === 'ExitWorktree') return refuse(`${tool}: ${WORKTREE_REASON}`)
    // Any isolation, one a later Claude Code adds too.
    if (AGENT_TOOLS.has(tool) && (fieldOf(input, 'isolation') ?? '') !== '') return refuse(ISOLATION_REASON)
    return ALLOW
```

- Что делает: Monitor с `ws` проходит, Bash без команды по-прежнему получает отказ. EnterWorktree, ExitWorktree и Agent
  с любым непустым `isolation` получают отказ с причиной.
- Почему здесь: `disallowedTools` не различает Agent с `isolation` и без него и не даёт агенту причины. `remote` не
  пишет в этот репозиторий через git, но такой агент работает в облаке, где этот guard его вызовов не судит.
- Без него: либо каждый Monitor с WebSocket-ом получает отказ, либо Product Session создаёт branch и worktree.
- Требование: [Что делаем](../issues/25-product-guard-и-push-guard-судят-monitor-как-shell.md#что-делаем)
- Риски и пробелы test-ов: Subagent, чьё собственное определение просит worktree, проходит: в вызове этого не видно.

## 4. Файл после `<` — не программа

Code: `src/main/agent/product-guard.ts:591-595` · key lines: 591, 595

```ts
    } else if (c === '>' || c === '<') {
      // Neither the descriptor of a redirection (`2>`, `0<`) nor its file is a word of the command.
      if (/^\d+$/.test(word)) inWord = false
      endWord()
      redirected = true
```

- Что делает: файл перенаправления ввода и номер его дескриптора не попадают в слова команды, как у `>`.
- Почему здесь: ticket называет `simpleCommands`; его читают и Product guard, и push guard.
- Без него: в `< list xargs git add` программой считается `list`, и запись проходит.
- Требование: [Что делаем](../issues/25-product-guard-и-push-guard-судят-monitor-как-shell.md#что-делаем)
- Риски и пробелы test-ов: слово here-string (`<<< x`) пропускается так же, у него свой случай в test-е.

## 5. Push через Monitor судит то же правило, что push через Bash

Code: `src/main/vendors/claude/push-guard.ts:57-58` · key lines: 58

```ts
    // The policy knows Bash but no Monitor: a push through Monitor is judged as the Bash command it is, hard denies too.
    const request: ApprovalRequest = { tool: shell === 'bash' ? 'Bash' : tool, input: fields }
```

- Что делает: политика scheduled run-а получает Monitor как `Bash`; владелец в карточке видит настоящее имя Monitor.
- Почему здесь: таблица политики (`auto-approve/policy.ts`) Monitor-а не знает и ответила бы `unknown-tool`.
- Без него: force push через Monitor ждал бы ответа владельца вместо отказа сразу, как у Bash.
- Требование: [Что делаем](../issues/25-product-guard-и-push-guard-судят-monitor-как-shell.md#что-делаем)
- Риски и пробелы test-ов: PowerShell политика по-прежнему не знает; его push ждёт владельца. Настоящий Claude Code не
  запускался: contract test идёт на fake agent.

## 6. Что сознательно не меняли

Таблицы политики Auto-approval и карточку разрешения (вторая — остаток worfy-polish 282).

## 7. Как проверено

- `node scripts/vitest-electron.mjs` на четырёх изменённых test-файлах — exit 0, с `--repeats 9` тоже exit 0.
- 54 test-файла прямых пользователей guard-ов — exit 0.
- 16 временных правок кода, каждая ломает одно правило, — каждая exit 1.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускали: полный набор гоняет CI.

## Проверить себя

1. Почему Monitor без `command` проходит, а Bash без `command` — нет?
   - Ответ: Monitor может следить за WebSocket-ом и тогда ничего не запускает; Bash без команды guard прочитать не может, и он отказывает.
   - Строки: `src/main/agent/product-guard.ts:175`
2. Что изменилось бы для `git push --force` через Monitor, если передать политике имя `Monitor`?
   - Ответ: политика не узнала бы команду, и вместо отказа сразу владелец получил бы вопрос.
   - Строки: `src/main/vendors/claude/push-guard.ts:58`

# Code story — mutation-2026-12-13-r11 01: push guard доходит до настоящего Claude Code: `git push` запуска по расписанию ждёт владельца

Kind: pr · Epic: mutation-2026-12-13-r11 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а S19-H1: в `sdkQueryFactory` (`src/main/vendors/claude/query.ts`)
удалена строка, которая передаёт push guard запуска по расписанию в `sessionOptions`. Session по расписанию на
настоящем Claude Code остаётся без push guard-а, и её `git push` уходит без одобрения владельца. Test-ы оставались
зелёными: contract test расписаний идёт через fake agent и зовёт `sessionOptions` сам, а
`test/unit/agent-query-factory.test.ts` проверял hook-и memory guard-а и Product Session, но не push guard. Ticket —
только test-ы; код верен, правки кода нет.

- Требование: [Что происходит](../issues/01-push-guard-доходит-до-настоящего-claude-code.md#что-происходит)

## 2. Push guard запуска доходит до hook-а настоящего Claude Code

Code: `test/unit/agent-query-factory.test.ts:226-234` · key lines: 230, 232, 233

```ts
      const pushGuard = (tool: string) => {
        seen.push(tool)
        return { allow: false as const, reason: 'push waits' }
      }
      const run = await hooksOf({ ...request(), cwd: join(home, 'repo'), pushGuard })
      expect(run).toBeDefined()
      expect(await run?.(call('Bash', { command: 'git push origin main' }), new AbortController().signal)).toMatchObject({ decision: 'deny', reason: 'push waits' })
      expect(seen).toEqual(['Bash'])
    })
```

- Что делает: передаёт в `sdkQueryFactory()` запрос с push guard-ом, который всегда отказывает, берёт PreToolUse hook
  из опций, ушедших в SDK `query()` (через `hooksOf` и `fakePreToolUse`), и вызывает его на `Bash` с
  `git push origin main`. Ждёт отказ с причиной guard-а и ровно один вызов guard-а.
- Почему здесь: Ticket называет этот файл и блок memory guard-а с его `hooksOf` и `call`; в блоке уже есть временный
  HOME, нужный `sdkQueryFactory`.
- Без него: с S19-H1 опции SDK не несут `hooks`, `run` — `undefined`, и `git push` Session по расписанию на настоящем
  Claude Code не ждёт владельца; ни один test этого не видит. То же, если push guard выпадет из цепочки `eachGuard`
  в `options.ts`.
- Требование: [Что делаем, п. 1–2](../issues/01-push-guard-доходит-до-настоящего-claude-code.md#что-делаем)
- Риски и пробелы test-ов: настоящий push guard расписаний (ожидание ответа владельца) здесь не участвует — его
  держит `test/contract/schedule-claude-push.test.ts`; порядок push guard-а после memory guard-а и guard-а Product
  Session этот test не проверяет.

## 3. Контроль: без push guard-а hook-а нет

Code: `test/unit/agent-query-factory.test.ts:236-239` · key lines: 238

```ts
    it('adds no hook when the run hands over no push guard', async () => {
      await sdkQueryFactory()({ ...request(), cwd: join(home, 'repo') })
      expect(sdkOptions()).not.toHaveProperty('hooks')
    })
```

- Что делает: тот же запрос в том же окружении, но без `pushGuard`, не даёт PreToolUse hook-а вовсе.
- Почему здесь: Ticket, п. 3: отказ в test-е выше должен идти именно от переданного guard-а, а не от другого guard-а
  этого окружения.
- Без него: hook, который ставится всегда и отказывает сам, мог бы выдать себя за push guard в test-е выше.
- Требование: [Что делаем, п. 3](../issues/01-push-guard-доходит-до-настоящего-claude-code.md#что-делаем)
- Риски и пробелы test-ов: not recorded.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/unit/agent-query-factory.test.ts`: с mutant-ом S19-H1 (строка `query.ts:510`
удалена) — exit 1, красный только test «hands the push guard…»; с mutant-ом «push guard убран из цепочки `eachGuard`»
(`options.ts:967`) — exit 1, красный тот же test; без mutant-ов — exit 0, 29 из 29. `pnpm typecheck`, `pnpm lint` —
exit 0.

## Проверить себя

1. Почему test дополнительно проверяет, что guard вызван ровно один раз с `Bash`, а не только ответ hook-а?
   Ответ: причина `push waits` есть только у переданного guard-а, а список вызовов показывает, что hook спросил именно
   его и на этом инструменте; отказ другого guard-а дал бы другую причину и пустой список.
   Строки: `test/unit/agent-query-factory.test.ts:226-233`
2. Почему contract test расписаний не убивал S19-H1?
   Ответ: он идёт через fake agent и зовёт `sessionOptions` сам, минуя `sdkQueryFactory`, где стоит удалённая строка;
   новый test берёт hook из опций, которые `sdkQueryFactory` отдаёт в SDK `query()`.
   Строки: `test/unit/agent-query-factory.test.ts:230-232`

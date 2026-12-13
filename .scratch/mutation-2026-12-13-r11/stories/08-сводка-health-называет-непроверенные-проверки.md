# Code story — mutation-2026-12-13-r11 08: сводка Health называет проверки, которые не смогли пройти

Kind: pr · Epic: mutation-2026-12-13-r11 · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а S19-M4 в chip-сводке проверок окружения
(`src/renderer/shell/FirstRunChecks.tsx`): условие «Everything is ready» `failed + warned + unchecked === 0` можно
сократить до `failed + warned === 0`, и test-ы остаются зелёными. Тогда сводка пишет «Everything is ready», когда
часть проверок не смогла пройти (статус `unknown`), и человек не видит, что их надо повторить. Test-ы
`test/unit/settings-health.test.tsx` проверяли сводку только на отчёте со строками `fail` и `warn`. Ticket — только
test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/08-сводка-health-называет-непроверенные-проверки.md#что-происходит)

## 2. Отчёт только из `ok` и `unknown` — сводка «1 not checked»

Code: `test/unit/settings-health.test.tsx:196-206` · key lines: 200, 205

```tsx
    handlers['firstRun.checks'] = () => ({
      ok: true,
      value: {
        checkedAt: '2026-10-13T00:00:00.000Z',
        checks: [check('claude-login', 'Claude Code', 'Sign-in'), check('github-access', 'Projects', 'GitHub access', { status: 'unknown', detail: 'no network' })],
      } satisfies FirstRunReport,
    })
    renderApp()
    const health = await openHealth()
    expect(rowsOf(health).map((each) => each.dataset.status)).toEqual(['unknown', 'ok'])
    expect(summaryOf(health)).toBe('1 not checked')
```

- Что делает: main отвечает на `firstRun.checks` отчётом из одной строки `ok` и одной строки `unknown`; test открывает
  Settings → Health, убеждается, что на экране обе строки, и читает текст chip-а сводки — «1 not checked».
- Почему здесь: Ticket называет этот файл, блок «Settings → Health: the section» и помощники `check`, `openHealth`,
  `summaryOf`; отчёт без `fail` и `warn` — единственный, где S19-M4 меняет видимый текст.
- Без него: с S19-M4 сводка — «Everything is ready» при непрошедшей проверке, и ни один test этого не видит.
- Требование: [Что делаем](../issues/08-сводка-health-называет-непроверенные-проверки.md#что-делаем)
- Риски и пробелы test-ов: вид chip-а для `unknown` (его класс) этим test-ом не проверен; та же сводка в диалоге First
  run проверяется только через общий компонент `FirstRunChecks`.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/unit/settings-health.test.tsx`: с mutant-ом S19-M4 — exit 1, красный только
новый test; с mutant-ом «счётчик `unchecked` убран из `counts`» — exit 1, красные новый test и test порядка строк; без
mutant-ов — exit 0, 54 из 54. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему в отчёте test-а нет ни одной строки `fail` или `warn`?
   Ответ: при `fail` или `warn` сумма `failed + warned` уже не ноль, и сводка с mutant-ом и без него одна и та же;
   разницу видно только когда все не-`ok` строки — `unknown`.
   Строки: `test/unit/settings-health.test.tsx:200-205`
2. Зачем test проверяет статусы строк до сводки?
   Ответ: он подтверждает, что строка `unknown` действительно дошла до экрана; иначе «1 not checked» могла бы
   отсутствовать по другой причине, чем mutant.
   Строки: `test/unit/settings-health.test.tsx:204-205`

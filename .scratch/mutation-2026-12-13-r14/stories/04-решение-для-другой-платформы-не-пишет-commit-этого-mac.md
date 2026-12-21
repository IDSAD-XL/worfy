# Code story — mutation-2026-12-13-r14 04: Решение приёмки для другой платформы не пишет в evidence commit Stable copy этого Mac

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Экран Acceptance отправляет решение Pass или Fail по ручному пункту Ticket-а вместе с местом проверки
`{ platform, copy, sha }`. Commit Stable copy этого Mac годится только для решения на платформе этого окна. Выживший
mutant S25-M7 убирает условие `platform === currentPlatform()`, и решение «проверено на windows», принятое на Mac без
Linked machine с Windows, уходит в Ticket с commit-ом Mac-сборки. Все test-ы файла при этом оставались зелёными: они
проверяли commit для платформы этого окна и для окна на PC, но не другую платформу без Linked machine.

- Требование: [Что происходит](../issues/04-решение-для-другой-платформы-не-пишет-commit-этого-mac.md#что-происходит)

## 2. Проверка, которую охраняет test

Code: `src/renderer/acceptance/AcceptanceView.tsx:210-212` · key lines: 211

```tsx
  const linked = linkedCommit(platform, currentPlatform(), shownOn, machines)
  const here = linked === null && shownOn === null && copy === 'stable' && platform === currentPlatform()
  const commit = linked?.sha ?? (here ? (state?.stableCommit ?? null) : null)
```

- Что делает: commit берётся у Linked machine выбранной платформы; иначе — commit Stable copy этого Mac, но только
  когда окно показывает эту Machine, копия — Stable и выбранная платформа совпадает с платформой окна. Иначе `commit`
  — `null`, и в `where` уходит `sha: '-'`. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 211 местом выжившего mutant-а S25-M7; почему «не знаем» записывается как `-` —
  not recorded.
- Без него: решение для Windows на Mac пишет в Ticket evidence, будто Windows-сборку с commit-ом Mac-сборки проверили.
- Требование: [Что происходит](../issues/04-решение-для-другой-платформы-не-пишет-commit-этого-mac.md#что-происходит)
- Риски и пробелы test-ов: копия `dev` при другой платформе отдельным test-ом не проверена; Ticket её не просит.

## 3. Новый test

Code: `test/unit/acceptance-view.test.tsx:426-443` · key lines: 430, 435, 438

```tsx
  it("a decision for another platform with no Linked machine on it names no commit: this Mac's Stable copy is not that build", async () => {
    // A window on a Mac (test/setup-dom.ts marks it so too; said here, as the test depends on it), no Linked machine.
    const before = document.documentElement.dataset.platform
    const { markPlatform } = await import('../../src/renderer/platform')
    markPlatform('mac')
    try {
      await view({ ...queue({ ready: [ROWS.cart] }), stableCommit: 'abcdef1234567' })
      await waitFor(() => expect(pane().dataset.key).toBe(key(3, 2)))
      fireEvent.click(screen.getByTestId('acceptance-platform'))
      fireEvent.click(await screen.findByRole('option', { name: 'windows' }))
      await waitFor(() => expect(textOf(screen.getByTestId('acceptance-platform'))).toContain('windows'))
      fireEvent.click(screen.getByTestId('acceptance-pass'))
      await waitFor(() => expect(ownerChecks()).toEqual([expect.objectContaining({ platform: 'windows', copy: 'stable', sha: '-' })]))
    } finally {
      if (before === undefined) delete document.documentElement.dataset.platform
      else document.documentElement.dataset.platform = before
    }
  })
```

- Что делает: окно на Mac, Linked machine нет, у Stable copy есть commit. Test выбирает в списке платформы `windows`,
  нажимает Pass и требует, чтобы ушло решение с `platform: 'windows'` и `sha: '-'`. Разметка платформы возвращается в
  `finally`.
- Почему здесь: Ticket просит test рядом с test-ом commit-а Stable copy (`:418`) и выбор платформы по образцу test-а
  окна на PC.
- Без него: mutant S25-M7 и сравнение платформы окна вместо выбранной проходят незамеченными.
- Требование: [Готово, когда](../issues/04-решение-для-другой-платформы-не-пишет-commit-этого-mac.md#готово-когда)
- Риски и пробелы test-ов: проверен только Pass; Fail идёт через тот же `where`, отдельного test-а нет.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/acceptance-view.test.tsx` — exit 0, 34 passed.
- Mutant S25-M7 (`&& platform === currentPlatform()` убрано): та же команда — exit 1, красный только новый test.
- Mutant `platform` → `windowPlatform` на `:211`: exit 1, красный только новый test.
- Mutant `here || copy === 'stable'` на `:212`: exit 1, красные новый test и два test-а окна на Linked machine.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test выбирает платформу в списке, а не ставит окну Windows?
   Ответ: mutant убирает сравнение выбранной платформы с платформой окна; если окно само на Windows, они совпадают,
   и mutant выживает.
   Строки: `src/renderer/acceptance/AcceptanceView.tsx:211`, `test/unit/acceptance-view.test.tsx:434-436`
2. Почему ожидается `sha: '-'`, хотя у Stable copy есть commit `abcdef1234567`?
   Ответ: этот commit — Mac-сборки; для Windows без Linked machine commit проверенной сборки неизвестен.
   Строки: `src/renderer/acceptance/AcceptanceView.tsx:211-212`, `test/unit/acceptance-view.test.tsx:438`

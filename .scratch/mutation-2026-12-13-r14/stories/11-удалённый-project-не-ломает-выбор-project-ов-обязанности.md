# Code story — mutation-2026-12-13-r14 11: Project, удалённый с Machine, не ломает выбор Project-ов обязанности Assistant

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

В Settings → Assistant → Duties обязанность, которая работает по Project-ам, показывает кнопки Project-ов и «All
Projects». Выбранными считаются только Project-ы, которые ещё есть на этой Machine. Mutation testing нашёл выживший
mutant S25-M3: фильтр по Project-ам этой Machine удалён, и все test-ы остались зелёными. С ним id удалённого Project-а
уходит в каждом новом списке, main отказывает («Not a Project of this Machine»), и человек не может ни сменить Project-ы
обязанности, ни вернуться к All Projects.

- Требование: [Что происходит](../issues/11-удалённый-project-не-ломает-выбор-project-ов-обязанности.md#что-происходит)

## 2. Фильтр, который охраняет новый test

Code: `src/renderer/settings/AssistantSection.tsx:240-247` · key lines: 243, 246

```tsx
  const all = duty.projects === 'all'
  const known = new Set(projects.map((project) => project.id))
  // A Project removed since it was picked is not offered again.
  const picked = all ? [] : (duty.projects as readonly string[]).filter((id) => known.has(id))
  const toggle = (id: string): void => {
    const next = picked.includes(id) ? picked.filter((each) => each !== id) : [...picked, id]
    void configureDuty(duty.id, { projects: next.length === 0 ? 'all' : next })
  }
```

- Что делает: строка 243 оставляет в выбранных только id Project-ов, которые main прислал в списке этой Machine;
  `toggle` строит из них новый список, а пустой список шлёт как `'all'`. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет `DutyProjects` и строку 243 местом выжившего mutant-а; что main отказывает Project-у
  не этой Machine, записано в Ticket-е.
- Без него: снять последний живой Project нельзя — уходит `['p-gone']` вместо `'all'`, и main отказывает.
- Требование: [Что происходит](../issues/11-удалённый-project-не-ломает-выбор-project-ов-обязанности.md#что-происходит)
- Риски и пробелы test-ов: отказ main на списке с чужим id здесь не проверяется — test смотрит только, что ушло из
  renderer.

## 3. Новый test

Code: `test/unit/settings-assistant.test.tsx:244-259` · key lines: 246, 250, 252, 255, 256

```tsx
  it('a picked Project removed from this Machine is left out: unpicking the last one sends All Projects, picking another sends only Projects of this Machine', async () => {
    const base = panel()
    const { sent } = await mount(appSettings(), { ...base, duties: base.duties.map((duty) => (duty.id === 'waits-for-user' ? { ...duty, projects: ['p-shop', 'p-gone'] } : duty)) })
    tab('Duties')
    const projects = within(screen.getByTestId('settings-assistant-duty-waits-for-user')).getByRole('group', { name: 'Waits for you: Projects' })
    expect(within(projects).getByRole('button', { name: 'shop' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(projects).getByRole('button', { name: 'shop' }))
    // Main has not answered with a new panel: the picked Projects on screen are the same for the next click.
    fireEvent.click(within(projects).getByRole('button', { name: 'api' }))
    await waitFor(() =>
      expect(sent('assistant.configureDuty')).toEqual([
        { dutyId: 'waits-for-user', projects: 'all' },
        { dutyId: 'waits-for-user', projects: ['p-shop', 'p-api'] },
      ]),
    )
  })
```

- Что делает: обязанность выбрана на `p-shop` и на `p-gone`, которого нет среди Project-ов этой Machine. Test
  нажимает «shop» и «api» по ролям и подписям и сверяет, что ушло в канал `assistant.configureDuty`.
- Почему здесь: Ticket просит test в блоке «Settings → Assistant: Duties» рядом с образцом про Project-ы обязанности.
- Без него: mutant S25-M3 выживает; с ним уходят `['p-gone']` и `['p-shop', 'p-gone', 'p-api']`.
- Требование: [Готово, когда](../issues/11-удалённый-project-не-ломает-выбор-project-ов-обязанности.md#готово-когда)
- Риски и пробелы test-ов: панель не перерисовывается ответом main между кликами, поэтому второй клик читает тот же
  выбор; так и задумано в Ticket-е.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/settings-assistant.test.tsx test/unit/settings-claude-memory.test.tsx` — exit 0, 38 passed.
- Mutant S25-M3 (фильтр удалён): `node scripts/vitest-electron.mjs test/unit/settings-assistant.test.tsx` — exit 1,
  красный только новый test.
- Второй mutant (`known.has(id) || id !== ''`): та же команда — exit 1, красный только новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему после клика «shop» уходит `'all'`, хотя в выбранных у обязанности два id?
   Ответ: `p-gone` отфильтрован как не Project этой Machine; без «shop» список пуст, а пустой список шлётся как `'all'`.
   Строки: `src/renderer/settings/AssistantSection.tsx:243-246`
2. Зачем test делает второй клик «api», если первый уже ловит mutant?
   Ответ: он проверяет, что удалённый id не попадает и в непустой список: с mutant-ом ушло бы `['p-shop', 'p-gone', 'p-api']`, и main бы отказал.
   Строки: `test/unit/settings-assistant.test.tsx:252-256`

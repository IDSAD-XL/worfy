# Code story — mutation-2026-12-13-r12 13: вход другим e-mail в той же организации виден как другой аккаунт

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Раздел Vendors в Settings показывает у каждого аккаунта Vendor-а, кто сейчас вошёл в его папку. Если вход не тот, что
аккаунт подтвердил, строка говорит «Signed in as another account». Один вход — это тот же e-mail и та же организация.
Mutation testing нашёл выживший mutant SX-1: без сравнения e-mail вход другим человеком той же организации показывался
как «Signed in». Прежний test другого входа менял e-mail и организацию вместе, а test Ticket-а r11/05 менял только
организацию, поэтому e-mail по отдельности не проверял никто.

- Требование: [Что происходит](../issues/13-другой-e-mail-в-той-же-организации-виден-как-другой-аккаунт.md#что-происходит)

## 2. Сравнение, которое держит новый test

Code: `src/renderer/settings/VendorsSection.tsx:92-94` · key lines: 93

```tsx
function sameSignIn(a: VendorAccountSignIn, b: VendorAccountSignIn): boolean {
  return a.email.trim().toLowerCase() === b.email.trim().toLowerCase() && (a.organization?.trim() ?? '') === (b.organization?.trim() ?? '')
}
```

- Что делает: два входа одинаковы, когда e-mail совпадает без учёта регистра и пробелов вокруг, а организации совпадают
  после обрезки пробелов. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 93 местом выжившего mutant-а SX-1.
- Без него: Session-ы аккаунта идут под чужим человеком той же организации без предупреждения в Settings.
- Требование: [Что происходит](../issues/13-другой-e-mail-в-той-же-организации-виден-как-другой-аккаунт.md#что-происходит)
- Риски и пробелы test-ов: not recorded.

## 3. Новый test

Code: `test/unit/settings-vendor-accounts.test.tsx:178-187` · key lines: 181, 185, 186

```tsx
  it('another e-mail in the same organisation is another account', async () => {
    preload([PERSONAL, WORK, CODEX_FIRST], {
      'claude-first': SIGNED_IN_PERSONAL,
      [WORK.id]: { signedIn: true, signIn: { email: 'other@example.com', organization: 'Example Org' }, plan: 'Claude Team' },
    })
    await renderSection()
    const work = await accountRow(WORK.id)
    await waitFor(() => expect(within(work).getByTestId('vendor-account-state').textContent).toBe('Signed in as another account: other@example.com · Example Org'))
    expect(work.dataset.state).toBe('other-account')
  })
```

- Что делает: папка аккаунта Work (подтверждён вход `dana.rivers@example.com` в «Example Org») вошла под
  `other@example.com` в той же «Example Org» — строка говорит «Signed in as another account» и несёт
  `data-state="other-account"`.
- Почему здесь: Ticket просит test в блоке «a Vendor with two accounts», рядом с test-ом Ticket-а r11/05, с проверкой
  через текст строки и её состояние.
- Без него: mutant SX-1 проходит незамеченным.
- Требование: [Готово, когда, п. 1](../issues/13-другой-e-mail-в-той-же-организации-виден-как-другой-аккаунт.md#готово-когда)
- Риски и пробелы test-ов: контроль «тот же e-mail в другом регистре — тот же вход» здесь не повторён: его держит
  test r11/05 в том же блоке.

## 4. Как проверено

- Без mutant-ов: `node scripts/vitest-electron.mjs test/unit/settings-vendor-accounts.test.tsx test/unit/settings-vendors.test.tsx` — exit 0, 19 passed.
- Mutant SX-1 (удалена часть про e-mail): `node scripts/vitest-electron.mjs test/unit/settings-vendor-accounts.test.tsx` — exit 1, красный только новый test.
- Mutant «`&&` заменён на `||`»: та же команда — exit 1, красные новый test и test r11/05.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему прежний test другого входа не ловил mutant SX-1?
   Ответ: он менял e-mail и организацию вместе; без сравнения e-mail различие организаций всё равно давало «другой
   аккаунт», а новый test оставляет организацию той же.
   Строки: `test/unit/settings-vendor-accounts.test.tsx:181`
2. Что увидит человек в Settings, если `sameSignIn` перестанет сравнивать e-mail?
   Ответ: строка аккаунта, в папку которого вошёл другой человек той же организации, покажет «Signed in» вместо
   «Signed in as another account».
   Строки: `src/renderer/settings/VendorsSection.tsx:93`

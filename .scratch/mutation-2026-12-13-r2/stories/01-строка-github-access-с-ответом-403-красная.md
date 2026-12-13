# Code story — mutation-2026-12-13-r2 01: Строка GitHub access первого запуска красная, когда GitHub отвечает на репозиторий 403

Kind: pr · Epic: mutation-2026-12-13-r2 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Строка GitHub access проверки первого запуска считает отказом и 404, и 403 без признаков rate limit: оба попадают в
`denied`, и строка становится `fail`. Test был только на 404. Mutant, который убирал 403 (`refused`) из `denied`,
выживал: все test-ы оставались зелёными, хотя с ним репозиторий, на который GitHub отвечает 403, давал зелёную строку.

- Требование: [Что происходит](../issues/01-строка-github-access-с-ответом-403-красная.md#что-происходит)

## 2. Правило, которое держит новый test

Code: `src/main/first-run/checks.ts:705-707` · key lines: 705, 707

```ts
  const denied = answers.filter((each) => each.access.kind === 'no-access' || each.access.kind === 'refused')
  if (denied.length > 0) {
    const named = denied.map(({ slug, access }) => (access.kind === 'refused' ? `${slug} (HTTP ${access.status})` : slug)).join(', ')
```

- Что делает: собирает репозитории, которые GitHub не дал прочитать (404 — `no-access`, 403 без rate limit —
  `refused`), и для `refused` добавляет к имени HTTP status.
- Почему здесь: Ticket называет `denied` (`:705`) в разделе файлов; код не менялся, его держит новый test.
- Без него: репозиторий с ответом 403 проходит мимо `denied`, и строка становится `ok` или `warn` — человек видит
  зелёную проверку при чужом аккаунте или отозванном доступе.
- Требование: [Что происходит](../issues/01-строка-github-access-с-ответом-403-красная.md#что-происходит)
- Риски и пробелы test-ов: 403 с заголовком `X-GitHub-SSO` — предмет другого Ticket-а (`worfy-auth-check/06`); этот
  test от текста SSO не зависит.

## 3. Test: 403 без rate limit — строка красная

Code: `test/contract/health-github-access.test.ts:179-184` · key lines: 181, 182, 183

```ts
  it('403 without a rate limit: critical, no access to the repository with the status, never ok', async () => {
    // GitHub refuses the account outright (another account's repository, access revoked): the row is red, not green.
    const checked = await rowOf({ accounts: [ALICE], repos: { 'acme/app': { alice: 403 } }, account: 'alice' })
    expect(checked).toMatchObject({ status: 'fail', severity: 'critical' })
    expect(checked.detail).toBe('no access to acme/app (HTTP 403) as alice')
  })
```

- Что делает: stand-in gh отвечает 403 на `acme/app` для аккаунта Project-а `alice`; test требует `fail`,
  `critical` и точный detail со статусом.
- Почему здесь: Ticket просит test в этом файле рядом с test-ом 404.
- Без него: mutant «убрать `refused` из `denied`» снова выживает.
- Требование: [Готово, когда, п. 1](../issues/01-строка-github-access-с-ответом-403-красная.md#готово-когда)
- Риски и пробелы test-ов: ответ stand-in-а на 403 не несёт заголовков rate limit; 403 с ними — ветка `unknown`
  в `repoAccess`, её этот test не проверяет. Случай нескольких репозиториев, где один 403, а другой 404, не взят.

## 4. Как проверено

- Без mutant-а `node scripts/vitest-electron.mjs test/contract/health-github-access.test.ts` — exit 0, 26 test-ов.
- Mutant «убрать `each.access.kind === 'refused'` из `denied`» (`checks.ts:705`) — exit 1.
- Mutant «detail без `(HTTP <status>)`» (`checks.ts:707`) — exit 1.
- Mutant «любой 403 — rate limit» (`&&` → `||`, `src/main/github/auth-diagnosis.ts:155`) — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate не запускался.

## Проверить себя

1. Почему без `refused` в `denied` строка для `alice` выходит именно `ok`, а не `warn`?
   Ответ: у Project-а задан аккаунт `alice`, а при заданном аккаунте и без отказов строка — `ok`.
   Строки: `test/contract/health-github-access.test.ts:181`
2. Почему test сравнивает detail целиком, а не только status?
   Ответ: так он ловит и mutant, который теряет HTTP status в тексте отказа.
   Строки: `test/contract/health-github-access.test.ts:183`

## 5. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13-r2 01 (the first-run GitHub access row is red on a 403). Test-only: no file under src/ changed, no existing test changed (only new tests). No sleep or timing bound added. The «Итог» line numbers and exit codes match.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): mutant `refused` removed from `denied` (`checks.ts:705`) → exit 1; reviewer's own «403 gives `no-access`» (`auth-diagnosis.ts:155`) → exit 1; clean → exit 0 (26/26).
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: medium — ticket mutation-2026-12-13-r2 01 (one reviewer for five test-only PRs)
> Review tokens: 90587 for the five PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head 0f595d1ff, now 783e7a379.

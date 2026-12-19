# Code story — worfy-auth-check 06: GitHub SSO: разбор `X-GitHub-SSO` и `partial-results`, ссылка авторизации в строке Project-а

Kind: pr · Epic: worfy-auth-check · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

SSO и SAML не распознавались в `src/`: 403 организации с SAML SSO строка GitHub access читала как «нет доступа» со
статусом, без организации и без ссылки, которая авторизует токен. Тестер с токеном, не авторизованным для SAML-организации,
видел «no access to <repo> (HTTP 403)» и не знал, что делать.

- Требование: [Что происходит](../issues/06-разбор-github-sso.md#что-происходит)

## 2. 403 с SSO отделяется от прочих отказов

Code: `src/main/github/auth-diagnosis.ts:159-166` · key lines: 161, 162, 163, 164

```ts
  if (code >= 500 || code === 429) return { kind: 'unknown', reason: `GitHub answered HTTP ${code}` }
  if (code === 403 && rateLimited(answer.output, headersOf(answer.output, status.index))) return { kind: 'unknown', reason: "GitHub's rate limit (HTTP 403)" }
  if (code === 403) {
    const sso = ssoOf(answer.output)
    if (sso?.kind === 'required') return { kind: 'sso', organization: sso.organization, url: sso.url }
    if (SAML.test(answer.output)) return { kind: 'sso', organization: null, url: null }
  }
  return { kind: 'refused', status: code }
```

- Что делает: 403, который не rate limit, с заголовком `X-GitHub-SSO: required` — это SSO с организацией и ссылкой; без
  заголовка, но со словами gh о SAML enforcement — SSO без ссылки; иначе прежний `refused`.
- Почему здесь: Ticket называет `src/main/github/auth-diagnosis.ts`; разбор ответа `gh api -i` Ticket-а 05 живёт здесь.
- Без него: SSO-отказ оставался бы «no access … (HTTP 403)» без шага для человека.
- Требование: [Что делаем, п. 1](../issues/06-разбор-github-sso.md#что-делаем)
- Риски и пробелы test-ов: fixtures написаны по документации GitHub, а не записаны у тестера: ответ Ticket-а 02 ещё не
  пришёл. Если gh или GitHub печатают иначе, test-ы этого не увидят.

## 3. Ссылка из заголовка — только страница SSO на github.com

Code: `src/main/github/auth-diagnosis.ts:203-224` · key lines: 204, 206, 207, 208, 216, 220, 222

```ts
function ssoLink(raw: string): { organization: string; url: string } | null {
  if (!URL.canParse(raw)) return null
  const link = new URL(raw)
  if (link.protocol !== 'https:' || link.hostname !== 'github.com' || link.port !== '' || link.username !== '' || link.password !== '') return null
  const page = SSO_PAGE.exec(link.pathname)
  if (page?.[1] === undefined || link.href.length > LINK_MAX) return null
  return { organization: page[1], url: link.href }
}

/** The `X-GitHub-SSO` header of a `gh api -i` answer, or null when it has none (the header, never the body). */
export function ssoOf(output: string): Sso | null {
  const status = STATUS_LINE.exec(output)
  if (status === null) return null
  const value = headersOf(output, status.index).get('x-github-sso')
  if (value === undefined) return null
  const partial = SSO_PARTIAL.exec(value)
  if (partial !== null) return { kind: 'partial-results', organizations: (partial[1] ?? '').split(',').map((each) => each.trim()).filter((each) => each !== '') }
  const required = SSO_REQUIRED.exec(value)
  if (required === null) return null
  const link = required[1] === undefined ? null : ssoLink(required[1])
  return { kind: 'required', organization: link?.organization ?? null, url: link?.url ?? null }
}
```

- Что делает: читает заголовок только среди заголовков ответа (не в теле и не в `Access-Control-Expose-Headers`, где
  имя `X-GitHub-SSO` стоит в каждом ответе); `partial-results` даёт id скрытых организаций; ссылку `required` пропускает,
  только если это https, хост ровно `github.com`, без порта и учётных данных, путь `/orgs/<org>/sso` или
  `/enterprises/<name>/sso`, не длиннее 2000 символов (предел `url` в контракте IPC).
- Почему здесь: ссылка приходит из сети и открывается в браузере системы — бриф называет это классом риска (права);
  проверка стоит там, где ссылка впервые читается.
- Без него: заголовок со ссылкой на чужой хост, `http://` или `https://github.com.evil…` превратился бы в кнопку Open link.
- Требование: [Что делаем, п. 1 и 2](../issues/06-разбор-github-sso.md#что-делаем)
- Риски и пробелы test-ов: страницы SSO на других путях github.com (если они есть) не получат кнопку — строка всё равно
  назовёт организацию и шаг.

## 4. Строка GitHub access: needs-user, Open link

Code: `src/main/first-run/checks.ts:709-716` · key lines: 709, 712, 713, 714, 715

```ts
  const sso = answers.flatMap(({ slug, access }) => (access.kind === 'sso' ? [{ organization: access.organization ?? slug.split('/')[0] ?? slug, url: access.url }] : []))
  if (sso.length > 0) {
    // An organization's SAML SSO (ticket 06): only the person authorizes the token, on GitHub's page the header names.
    const organizations = [...new Set(sso.map((each) => each.organization))].join(', ')
    const link = sso.find((each) => each.url !== null)?.url ?? null
    const hint = link === null ? `Authorize the token for ${organizations}: Configure SSO of the token on GitHub` : `Authorize the token for ${organizations}`
    return result(row('fail', `GitHub refused: the token from ${tokenFrom(source)} is not authorized for ${organizations}`, hint, null, link === null ? [] : [{ id: 'open-link', label: 'Open link', url: link }]))
  }
```

- Что делает: SSO — `fail` (critical по таблице `severity.ts`, без правки), без кнопки `safe`, то есть needs-user; detail
  «GitHub refused: the token from <источник> is not authorized for <org>», шаг «Authorize the token for <org>», кнопка
  Open link с проверенной ссылкой. Организация без ссылки — владелец repo. Проверка идёт после 401 и до прочих отказов.
- Почему здесь: Ticket называет `src/main/first-run/checks.ts` (строка GitHub access) и текст строки.
- Без него: PR inbox (Ticket 07 берёт причину из этой строки) и Health check показывали бы «no access», а не SSO.
- Требование: [Что делаем, п. 2](../issues/06-разбор-github-sso.md#что-делаем)
- Риски и пробелы test-ов: при нескольких организациях с SSO кнопка одна — ссылка первой; шаг называет все. Renderer уже
  открывал `open-link` с `url` через `shell.openExternal` (Changelog), его не правили.

## 5. Что сознательно не меняли

- `partial-results` в поиске PR inbox (`src/main/github/inbox.ts`): spike Ticket-а 02 его не подтвердил, поэтому по
  пункту 3 Ticket-а строка читает только REST каждого repo; 200 с `partial-results` остаётся `ok`.
- Комментарии `src/shared/ipc/first-run.ts` («`open-link` is not wired yet (ticket 06)») и `FirstRunChecks.tsx` — вне
  следа Ticket-а.

## 6. Как проверено

- `node scripts/vitest-electron.mjs` на `auth-diagnosis`, `gh-auth-text`, `github-health`, `health-github-access`,
  `first-run-checks`, `github-prs`, `pr-inbox` — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` (с check-personal и
  evidence-check `--changed`) — exit 0.
- Mutant-ы: без проверки хоста, https, учётных данных, порта, длины, пути страницы SSO, без слов gh о SAML, без ветки SSO,
  без кнопки Open link — все 9 убиты.
- e2e `test/e2e/pr-inbox.spec.ts` (SSO 403 stand-in gh) локально не запускался — его гоняет CI.

## Проверить себя

1. Почему строка `X-GitHub-SSO` в теле ответа или в `Access-Control-Expose-Headers` не делает ответ SSO-отказом?
   Ответ: `ssoOf` берёт значение только из заголовков до пустой строки и по точному имени `x-github-sso`; имя в списке
   другого заголовка и строка в теле не читаются.
   Lines: `src/main/github/auth-diagnosis.ts:203-224`
2. Что увидит человек, если заголовок указывает на `https://github.com.evil.example/orgs/acme/sso`?
   Ответ: ту же SSO-строку с организацией из владельца repo и шагом «Configure SSO of the token on GitHub», но без кнопки
   Open link: хост не равен `github.com`.
   Lines: `src/main/first-run/checks.ts:709-716`

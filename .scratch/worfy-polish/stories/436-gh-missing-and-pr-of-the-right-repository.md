# Code story — worfy-polish 436: `gh` не установлен — это не отказ во входе; `PR: #N` ведёт в репозиторий Ticket-а

Kind: pr · Epic: worfy-polish · Ticket: 436 · PR: - · Language: ru

## 1. Что было не так

Если gh на машине не было или он не ответил вовремя, worfy писал «no gh login for …» и показывал отказ во входе. А голый
`PR: #12` Ticket-а с `Repo: lib` кнопка Code story и Open PR в Acceptance брали из первого репозитория Project-а: там под этим номером другой PR.

- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)

## 2. «no gh login» — только по ответу gh

Code: `src/main/github/prs.ts:205-209` · key lines: 206, 207, 208

```ts
      // gh's own reason (no login, gh not found); it never contains a token.
      const reason = messageOf(error)
      if (!NO_LOGIN.test(reason)) throw new Error(`gh auth token -u ${account} failed: ${reason}`, { cause: error })
      throw new Error(`no gh login for ${account}, the Project's GitHub account: ${reason}; ${how}`, { cause: error })
    }
```

- Что делает: если gh сам сказал «no oauth token found», причина остаётся «no gh login for …» с подсказкой, как войти. Иначе это «gh auth token … failed» с причиной.
- Почему здесь: ticket называет `accountAuth` и требует оставить эти слова только там, где gh ответил, что входа нет.
- Без него: Health check узнаёт отказ во входе по тексту и показывает его, когда gh просто не установлен.
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: слова gh записаны с версии 2.97; если gh их сменит, отсутствие входа станет `gh unavailable`. Настоящий gh не запускался.

## 3. Строка GitHub access при timeout

Code: `src/main/first-run/checks.ts:678-680` · key lines: 679, 680

```ts
      // Only gh's answer that it has no such login (or no token of it) is a sign-in to repair.
      if (!isSignInFailure(reason)) return result(row('unknown', `Couldn't check: ${redactSecrets(reason)}`))
      return result(signInAs(login, variable, platform))
```

- Что делает: сбой, который не отказ во входе, даёт `unknown`; отказ — `fail` с кнопкой входа.
- Почему здесь: ticket требует, чтобы строка GitHub access не краснела, когда gh не ответил вовремя; она спрашивает токен сама.
- Без него: строка говорила бы «no gh login» и предлагала войти, хотя вход есть.
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: timeout в test-е изображает отказ `gh auth token`; настоящий gh не запускался.

## 4. Одно правило для голого номера

Code: `src/shared/workflow/types.ts:133-136` · key lines: 135

```ts
export function ticketPrsOf(ticket: Parameters<typeof repoFactsOf>[0]): TicketPr[] {
  const { repos, prs } = repoFactsOf(ticket)
  return repos.length === 1 ? prs.map((pr) => (pr.repo === null ? { ...pr, repo: repos[0]! } : pr)) : prs
}
```

- Что делает: у Ticket-а с одной строкой `Repo:` голый PR получает её репозиторий. Без `Repo:` или с несколькими репозиторий остаётся неизвестным.
- Почему здесь: ticket просит одно общее правило, а не третью копию; копия в `epic-overview.ts` заменена этим вызовом.
- Без него: каждый вид решал бы сам, и часть снова брала бы первый репозиторий.
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: голый номер у Ticket-а с несколькими `Repo:` по-прежнему берётся из первого репозитория.

## 5. Имя репозитория в Project-е из одного

Code: `src/main/stories/by-button.ts:179-184` · key lines: 180, 181

```ts
function repoNamed(repos: readonly StoryRepo[], asked: string | null): StoryRepo | null {
  if (asked === null) return repos[0] ?? null
  if (repos[0]?.name === null && !asked.includes('/')) return repos[0]
  const wanted = asked.toLowerCase()
  return repos.find((one) => one.slug.toLowerCase() === wanted) ?? repos.find((one) => one.name?.toLowerCase() === wanted) ?? null
}
```

- Что делает: находит репозиторий по имени. Если у единственного репозитория имени в Profile нет, любое простое имя — это он; `owner/name` по-прежнему сравнивается.
- Почему здесь: ticket называет `by-button.ts`; кнопка теперь присылает имя из `Repo:` и там, где раньше присылала пусто.
- Без него: в Project-е из одного репозитория Ticket с `Repo:` получил бы «is not a repository of this Project».
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: опечатка в `Repo:` там не заметна, как и раньше.

## 6. Open PR в Acceptance

Code: `src/renderer/acceptance/AcceptanceView.tsx:266-269` · key lines: 268, 269

```tsx
  const projectRepos = useProjectRepos(root)
  // The queue carries the number alone: the repository it is in is said by the model's Ticket.
  const pr = ticketPrsOf({ ...full, pr: ticket.pr }).find((each) => each.number === ticket.pr)
  const prPage = pr === undefined ? null : prUrl(pr, repoUrl, projectRepos !== undefined && projectRepos.repos.length < 2)
```

- Что делает: берёт PR с репозиторием из Ticket-а модели и строит адрес, только если это репозиторий корня.
- Почему здесь: ticket называет `AcceptanceView.tsx`; `prUrl` перенесён из вкладки Work обзора Epic-а, где правило уже было.
- Без него: кнопка открывала бы PR корня с тем же номером.
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: для PR другого репозитория кнопки нет: его страницу окно не знает.

## 7. Story с `PR -`: код и вопросы

Code: `src/main/stories/code.ts:196-199` · key lines: 197, 198

```ts
export function repoFolderOf(layout: Pick<ProjectLayout, 'root' | 'repos'>, repo: string | null): string | null {
  if (repo === null || layout.repos.length < 2) return layout.root
  return layout.repos.find((one) => one.name.toLowerCase() === repo.toLowerCase())?.path ?? null
}
```

- Что делает: даёт папку, где gh и git читают PR: корень или клон названного репозитория. Неизвестное имя — `null`, и запроса нет.
- Почему здесь: ticket просит пройти и другие места, где из `PR:` получается запрос; это код шага в Silent mode и вопрос к story.
- Без него: gh спрашивал бы PR с тем же номером в корне, и story показала бы чужой commit.
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: номер из заголовка самой story читается в корне, репозитория там нет.

## 8. Что сознательно не меняли

- Главы Epic story читаются из первого репозитория: это записанный предел.
- Ссылки `PR #N` и SHA в Evidence ведут в репозиторий корня.
- `src/shared/pr-inbox/rows.ts` остался как есть: он ищет PR во всех репозиториях Ticket-а.

## 9. Как проверено

- 15 новых test-ов без исправления: exit 1; с ним, все изменённые test-файлы с `--repeats 9`: exit 0.
- 114 test-файлов, которые берут изменённые модули: exit 0. `pnpm typecheck`, `pnpm lint`: exit 0.
- 20 mutant-ов, все красные. gate fast, e2e, окно Electron, настоящий gh и Windows не проверялись.

## Проверить себя

### 1. gh есть, вход есть, но GitHub отвечает 401. Что увидит человек и почему это не изменилось?
Ответ: `GitHub sign-in`: токен gh дал, поэтому `accountAuth` не падает, а отказ приходит от следующего вызова со словами HTTP 401.
Строки: `src/main/github/prs.ts:205-209`

### 2. Почему у Ticket-а с двумя строками `Repo:` голый номер не получает репозитория?
Ответ: заголовок не говорит, какому из двух он принадлежит, а угадывать правило не должно.
Строки: `src/shared/workflow/types.ts:133-136`

### 3. Почему для Ticket-а с `Repo: lib` в Acceptance нет Open PR, а не ссылка на `lib`?
Ответ: окно знает только страницу репозитория корня, а адрес другого не угадывается.
Строки: `src/renderer/acceptance/AcceptanceView.tsx:266-269`

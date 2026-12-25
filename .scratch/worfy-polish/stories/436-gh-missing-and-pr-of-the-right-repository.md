# Code story — worfy-polish 436: `gh` не установлен — это не отказ во входе; `PR: #N` ведёт в репозиторий Ticket-а

Kind: pr · Epic: worfy-polish · Ticket: 436 · PR: - · Language: ru

## 1. Что было не так

Если gh на машине не было или он не ответил вовремя, worfy писал «no gh login for …» и показывал отказ во входе. А голый
`PR: #12` Ticket-а с `Repo: lib` кнопка Code story и Open PR в Acceptance брали из первого репозитория Project-а: там под этим номером другой PR.

- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)

## 2. «no gh login» — только по ответу gh

Code: `src/main/github/prs.ts:206-210` · key lines: 207, 208, 209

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

Code: `src/shared/workflow/types.ts:135-138` · key lines: 137

```ts
export function ticketPrsOf(ticket: Parameters<typeof repoFactsOf>[0], single = false): TicketPr[] {
  const { repos, prs } = repoFactsOf(ticket)
  return repos.length === 1 && !single ? prs.map((pr) => (pr.repo === null ? { ...pr, repo: repos[0]! } : pr)) : prs
}
```

- Что делает: у Ticket-а с одной строкой `Repo:` голый PR получает её репозиторий. В Project-е из одного репозитория (`single`) он остаётся без имени: это PR самого Project-а, как бы ни звала его строка `Repo:`.
- Почему здесь: ticket просит одно общее правило, а не третью копию; копия в `epic-overview.ts` заменена этим вызовом.
- Без него: каждый вид решал бы сам. А без `single` имя из `Repo:` не отличить от имени из `PR: lib#12`, и чужой PR сошёл бы за свой.
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: голый номер у Ticket-а с несколькими `Repo:` по-прежнему берётся из первого репозитория.

## 5. Какой репозиторий назван

Code: `src/main/stories/by-button.ts:176-185` · key lines: 177, 179, 180, 181, 182

```ts
function repoNamed(repos: readonly StoryRepo[], asked: string | null): StoryRepo | null {
  if (asked === null) return repos[0] ?? null
  const wanted = asked.toLowerCase()
  return (
    repos.find((one) => one.slug.toLowerCase() === wanted) ??
    repos.find((one) => one.name?.toLowerCase() === wanted) ??
    repos.find((one) => one.slug.slice(one.slug.indexOf('/') + 1).toLowerCase() === wanted) ??
    null
  )
}
```

- Что делает: без имени это первый репозиторий. Имя сравнивается с `owner/name`, с именем в Profile, потом с именем на GitHub; незнакомое — отказ.
- Почему здесь: ticket называет `by-button.ts`; по этому правилу кнопка находит репозиторий, а сборка — Ticket своего PR.
- Без него: `PR: lib#212` в Project-е из одного репозитория открыл бы его собственный PR 212.
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если репозиторий, который знает Profile, лежит не на GitHub, имя сравнивается только с остальными.

## 6. Open PR в Acceptance

Code: `src/renderer/workflow/pr-url.ts:15-20` · key lines: 17, 18

```ts
  if (pr.repo !== null) {
    const name = pr.repo.toLowerCase()
    const clone = project?.repos.find((each) => each.name.toLowerCase() === name)
    const own = project !== undefined && clone !== undefined ? sameFolder(clone.path, project.root) : name === page.slice(page.lastIndexOf('/') + 1).toLowerCase()
    if (!own) return null
  }
```

- Что делает: PR с именем репозитория получает ссылку, если клон с этим именем и есть корень Project-а. Имя на GitHub решает только для имени, которого в Profile нет.
- Почему здесь: ticket называет `AcceptanceView.tsx`; он передаёт сюда корень и репозитории Project-а.
- Без него: кнопка открывала бы PR корня с тем же номером или пропадала бы, когда папка названа иначе, чем репозиторий на GitHub.
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вкладка Work обзора Epic-а репозиториев не спрашивает и сравнивает по имени на GitHub, как раньше.

## 7. Story с `PR -`: код и вопросы

Code: `src/main/stories/code.ts:199-202` · key lines: 200, 201

```ts
export function repoFolderOf(layout: Pick<ProjectLayout, 'root' | 'repos'>, repo: string | null): string | null {
  if (repo === null) return layout.root
  return layout.repos.find((one) => one.name.toLowerCase() === repo.toLowerCase())?.path ?? null
}
```

- Что делает: даёт папку, где gh и git читают PR: корень для PR без имени или клон названного репозитория. Неизвестное имя — `null`, и запроса нет.
- Почему здесь: ticket просит пройти и другие места, где из `PR:` получается запрос; это код шага в Silent mode и вопрос к story.
- Без него: gh спрашивал бы PR с тем же номером в корне, и story показала бы чужой commit.
- Требование: [Что происходит и что делаем](../issues/436-gh-missing-and-pr-of-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: номер из заголовка самой story читается в корне, репозитория там нет.

## 8. Что сознательно не меняли

- Главы Epic story читаются из первого репозитория: это записанный предел.
- Ссылки `PR #N` и SHA в Evidence ведут в репозиторий корня.
- `src/shared/pr-inbox/rows.ts` остался как есть: он ищет PR во всех репозиториях Ticket-а.
- Вкладка Work обзора Epic-а при открытии не вызывает ни одного channel-а, поэтому сравнивает имя с GitHub, как раньше.

## 9. Как проверено

- Test-ы написаны до исправления и были красными: 15 в первом круге, 17 во втором (после review).
- Изменённые test-файлы с `--repeats 9`: exit 0 в обоих кругах. `pnpm typecheck`, `pnpm lint`: exit 0.
- Test-файлы затронутых модулей: 114 в первом круге, 222 во втором; 5 из них упали под нагрузкой, почти все по timeout; повтор зелёный.
- По 20 mutant-ов в каждом круге, все красные. gate fast, e2e, окно Electron, настоящий gh и Windows не проверялись.

## Проверить себя

### 1. gh есть, вход есть, но GitHub отвечает 401. Что увидит человек и почему это не изменилось?
Ответ: `GitHub sign-in`: токен gh дал, поэтому `accountAuth` не падает, а отказ приходит от следующего вызова со словами HTTP 401.
Строки: `src/main/github/prs.ts:206-210`

### 2. Почему у Ticket-а с двумя строками `Repo:` голый номер не получает репозитория?
Ответ: заголовок не говорит, какому из двух он принадлежит, а угадывать правило не должно.
Строки: `src/shared/workflow/types.ts:135-138`

### 3. Project из одного репозитория `shop/demo-cart` в папке `checkout-3`. Чей PR 212 у Ticket-а с `Repo: demo-cart` и `PR: #212`, а чей — у Ticket-а с `PR: lib#212`?
Ответ: первый — PR самого Project-а: голый номер там всегда его. Второй — PR репозитория `lib`, которого в Project-е нет: story не строится, запроса к gh нет.
Строки: `src/shared/workflow/types.ts:135-138`, `src/main/stories/by-button.ts:176-185`

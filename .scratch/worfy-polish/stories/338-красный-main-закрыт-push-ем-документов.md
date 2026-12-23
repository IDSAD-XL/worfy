# Code story — worfy-polish 338: Красный main показан зелёным после push-а одних документов

Kind: pr · Epic: worfy-polish · Ticket: 338 · PR: - · Language: ru

## 1. Что было не так

Состояние main решал новейший commit с результатом. Push одних документов получал SKIPPED у test-ов и зелёный `ci-ok`, а SKIPPED
считался успехом. Пункт «CI of main is red» закрывался, хотя main оставался сломан.

- Требование: [Что происходит](../issues/338-красный-main-закрыт-push-ем-документов.md#что-происходит)

## 2. Упавший check помнится, пока не пройдёт

Code: `src/main/github/main-ci.ts:166-176` · key lines: 168, 169, 174

```ts
function settle(broken: Map<string, Broken>, commit: Commit): void {
  const checks = checksOf(commit)
  for (const check of checks) if ((check.conclusion ?? check.state) === 'SUCCESS') broken.delete(keyOf(check))
  for (const [key, each] of broken) if (goneFrom(commit, key, each)) broken.delete(key)
  const listed = new Set(checks.map(keyOf))
  for (const check of checks) {
    const failure = failureOf(check)
    // A run cancelled beside a real failure broke nothing.
    if (failure !== null && failure !== 'CANCELLED') broken.set(keyOf(check), { workflow: workflowOf(check), listed })
  }
}
```

- Что делает: Принимает очередной commit. Check с SUCCESS и check, которого больше нет в CI, уходят из `broken`, упавшие в этом commit-е добавляются. SKIPPED, NEUTRAL и отсутствие не меняют ничего.
- Почему здесь: `src/main/github/main-ci.ts` назван в «Где в коде»; образец правила — `harness/bin/land`.
- Без него: зелёный `ci-ok` push-а документов закрывал бы серию, хотя test-ы не запускались.
- Требование: [Что делаем](../issues/338-красный-main-закрыт-push-ем-документов.md#что-делаем)
- Риски и пробелы test-ов: workflow по расписанию, упавший на commit-е main, теперь держит main красным до своего успешного run-а.

## 3. Серия считается от старого commit-а к новому

Code: `src/main/github/main-ci.ts:208-218` · key lines: 214, 215

```ts
  const settled = ref.target.history.nodes.filter((commit) => stateOf(commit) !== null)
  if (settled.length === 0) return null
  const broken = new Map<string, Broken>()
  let first: Commit | null = null
  // From the oldest: gh gives the newest first.
  for (const commit of settled.reverse()) {
    settle(broken, commit)
    first = broken.size === 0 ? null : (first ?? commit)
  }
  if (first === null) return { repo, branch, state: 'green' }
  return { repo, branch, state: 'red', commit: first.oid, redSince: failedAt(first) ?? now(), pr: prOf(first, branch) }
```

- Что делает: Проходит commit-ы с результатом от старого к новому. Main красный, пока в `broken` кто-то есть; начало серии — первый commit, который сломал main.
- Почему здесь: это чтение отвечает, красный ли main; файл назван в «Где в коде».
- Без него: новейший зелёный commit решал бы за все прежние.
- Требование: [Что делаем](../issues/338-красный-main-закрыт-push-ем-документов.md#что-делаем)
- Риски и пробелы test-ов: читаются 20 commit-ов: серия, чьи красные commit-ы все старше, читается зелёной. Это записано в комментарии у запроса и на странице Assistant-а.

## 4. Переименованный check не держит main вечно

Code: `src/main/github/main-ci.ts:156-163` · key lines: 157, 161

```ts
function goneFrom(commit: Commit, key: string, broken: Broken): boolean {
  if (broken.workflow === null || (commit.statusCheckRollup?.contexts.nodes.length ?? 0) >= MAIN_CI_CHECKS) return false
  const run = checksOf(commit).filter((check) => workflowOf(check) === broken.workflow)
  return (
    run.length > 0 &&
    run.every((check) => check.checkSuite?.status === 'COMPLETED' && keyOf(check) !== key && (check.conclusion !== 'SKIPPED' || broken.listed.has(keyOf(check))))
  )
}
```

- Что делает: Check-а больше нет, если run его workflow дошёл до конца без него и не пропустил job, которого не было в красном commit-е.
- Почему здесь: ticket требует назвать правило и test на него; оно стоит рядом с `settle`, единственным местом вызова.
- Без него: после переименования job-а main оставался бы красным, пока красный commit не уйдёт из последних 20.
- Требование: [Что делаем](../issues/338-красный-main-закрыт-push-ем-документов.md#что-делаем)
- Риски и пробелы test-ов: если пропал сам workflow, это не отличить от push-а, который его не запускал: тогда действует только окно в 20 commit-ов.

## 5. Что сознательно не меняли

- Отменённые run-ы и отметки агентов (`review`, `check/*`, `deploy`) по-прежнему ничего не говорят.
- `harness/bin/land` не тронут: там правило уже верное.
- Окно в 20 commit-ов и один запрос на репозиторий. Запрос стал длиннее на `checkSuite`, цена прежняя: 1 point.

## 6. Как проверено

- `test/unit/assistant-main-ci-check.test.ts` с `--repeats 9` — exit 0. До правки 6 из новых test-ов красные.
- 12 mutant-ов `main-ci.ts`, все красные.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. В красном commit-е упал `linux-tests (2/3)`, в следующем есть `linux-tests` со SKIPPED. Почему main остаётся красным?
Ответ: matrix, пропущенная целиком, стоит под одним именем. Такого SKIPPED в красном commit-е не было, поэтому check не считается удалённым.
Строки: `src/main/github/main-ci.ts:156-163`

### 2. Почему отсутствие check-а засчитывается только в завершённом run-е?
Ответ: job появляется в списке, когда до него дошла очередь. В идущем run-е упавший check ещё может появиться.
Строки: `src/main/github/main-ci.ts:156-163`

### 3. Один commit починил `lint`, другой — `test`, вместе они не проходили ни разу. Main зелёный?
Ответ: да. Каждый check уходит из `broken` сам, когда прошёл, и после второго commit-а там пусто.
Строки: `src/main/github/main-ci.ts:166-176`

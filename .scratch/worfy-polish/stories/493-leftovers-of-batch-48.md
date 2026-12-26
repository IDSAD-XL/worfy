# Code story — worfy-polish 493: Остатки review batch-а 48: недостающие test-ы, текст файла в ошибке review-history, PR глав Epic-а

Kind: pr · Epic: worfy-polish · Ticket: 493 · PR: - · Language: ru

## 1. Что было не так

Остатки review batch-а 48. review-history печатал слова `JSON.parse` вместе с куском файла. Story Epic-а читала PR всех глав из первого репозитория Project-а. «Move to line» ждал комментарий, которого уже нет. Run, который человек остановил, пока читался красный main, кончался с `main-red`. Четыре места, где код верен, не держал ни один test.

- Требование: [Что происходит и что делаем](../issues/493-leftovers-of-batch-48.md#что-происходит-и-что-делаем)

## 2. Место вместо куска текста

Code: `harness/bin/review-history:279-287` · key lines: 284, 285

```js
function parsed(text, what, above = 0) {
    try {
        return JSON.parse(text)
    } catch {
        // The place, not the parser's own reason: it quotes the text, and this line stays in the transcript.
        const { line, column } = jsonPlace(text)
        throw fail(`${what} is not valid JSON at line ${above + line}, column ${column}`)
    }
}
```

- Что делает: разбирает JSON; если не вышло, говорит строку и колонку, где текст перестаёт быть JSON. `above` сдвигает номер строки для `.jsonl`.
- Почему здесь: ticket называет `harness/bin/review-history` и `json-place.cjs`, как в `pr-reply-draft`; объединить два места в одну функцию — выбор этого PR.
- Без него: слова чужих review остались бы в транскрипте: `JSON.parse` цитирует текст вокруг ошибки.
- Требование: [Что происходит и что делаем](../issues/493-leftovers-of-batch-48.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: колонка считается по символам JavaScript, а не по байтам.

## 3. PR главы — в её репозитории

Code: `src/main/stories/by-button.ts:452-454` · key lines: 452, 453, 454

```ts
        const repo = repoOfPr(pr.repo, repos, clones)
        const noRepo = repos.length === 0 ? notReady.noRepo(language) : notReady.otherRepo(language, pr.repo ?? clones[0] ?? '-')
        const head = repo === null ? noRepo : await this.deps.pr(repo, pr.number).then(
```

- Что делает: находит репозиторий по строкам `PR:` и `Repo:` Ticket-а и читает head PR в нём. Репозитория нет на GitHub — глава не готова, и причина его называет.
- Почему здесь: ticket просит брать репозиторий из строки `PR:`, как в story по PR; это правило вынесено в `repoOfPr`, им пользуются оба.
- Без него: глава взяла бы head чужого PR с тем же номером.
- Требование: [Что происходит и что делаем](../issues/493-leftovers-of-batch-48.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: запрос по-прежнему читает checkout первого репозитория: у запроса одна папка.

## 4. Перенос, которому нечего переносить

Code: `src/renderer/pr-review/review-comments.tsx:548-551` · key lines: 548, 549, 550

```tsx
    if (lostMove === null || own.current > 0) return
    if (alone) showToast({ kind: 'info', key: 'pr-review-comment-lost', text: lostText(lostMove) })
    setMoving(null)
  }, [lostMove, alone, ownEnded])
```

- Что делает: когда комментария переноса в черновике больше нет, показывает toast и прекращает перенос. Пока идёт изменение этого окна, ничего не решает.
- Почему здесь: ticket просит тот же toast, что при закрытии Edit; `alone` не даёт показать его дважды.
- Без него: человек выбрал бы строку и получил отказ.
- Требование: [Что происходит и что делаем](../issues/493-leftovers-of-batch-48.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: два настоящих окна вместе не запускались.

## 5. Свой Save — не чужое изменение

Code: `src/renderer/pr-review/review-comments.tsx:497-497` · key lines: 497

```tsx
    if (edited !== null && commentPlace(left, refOf(edited)) === -1) setMoving((was) => (sameComment(was, edited) ? saved : was))
```

- Что делает: после Save отдаёт переносу комментарий в том виде, в каком он сохранён, если прежнего в черновике не осталось.
- Почему здесь: в ticket-е этого нет: без строки новый toast говорил бы «changed elsewhere» о правке, сделанной здесь.
- Без него: Save открытого Edit обрывал бы перенос того же комментария.
- Требование: [Что происходит и что делаем](../issues/493-leftovers-of-batch-48.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: из двух одинаковых комментариев перенос остаётся со своим: на это есть test.

## 6. Причина остановки — та, что выбрал человек

Code: `src/main/autopilot/run.ts:3539-3545` · key lines: 3541, 3543

```ts
  private async stoppedOnRedMain(run: Run): Promise<boolean> {
    if (!(await this.mainIsRed(run))) return false
    if (run.stopRequested) await this.feed(run, { type: 'stop', reason: 'user-stop' })
    // The step of a Force stop or of the app's quit waits behind this one and ends the run with its own reason.
    else if (!run.rushed) await this.feed(run, { type: 'main-red' })
    return true
  }
```

- Что делает: на красном main кончает Run: после Stop — с `user-stop`, после Force stop ждёт его собственный шаг, иначе — с `main-red`.
- Почему здесь: ticket называет `run.ts`; продолжение и set-aside спрашивали main одинаково, теперь через один метод.
- Без него: остановленный человеком Run был бы «failed» в Run history и срочной строкой у Assistant-а.
- Требование: [Что происходит и что делаем](../issues/493-leftovers-of-batch-48.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: оба места держат test-ы; crash worfy за секунды между Stop и `run-stopped` не проверялся.

## 7. Ticket остановленного Run-а не теряется

Code: `src/shared/autopilot/checkpoint.ts:73-73` · key lines: 73

```ts
const RESUMABLE_STOPS: ReadonlySet<string> = new Set(['user-force-stop', 'session-error', 'discarded', 'main-red', 'user-stop'])
```

- Что делает: Ticket-ы, которые назвал `run-stopped` с `user-stop`, следующий Run берёт в свой первый Wave, как после `main-red`.
- Почему здесь: в ticket-е этого нет, нашёл review: следующий Run читает журнал, а не состояние на экране.
- Без него: Ticket остался бы `claimed`, никто над ним не работал бы, а следующий Run кончился бы с `no-ready-wave`.
- Требование: [Что происходит и что делаем](../issues/493-leftovers-of-batch-48.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правило верно, пока Stop посреди Wave не называет Ticket-ов: на это есть test.

## 8. Что сознательно не меняли

- Отказ main на перенос, если окно ещё не узнало об удалении: причина видна над diff-ом, как раньше.
- `boundaryWaits`, снятие паузы в `continuity.ts`, `changed` и `clones` приложения: код верен, добавлены только test-ы.

## 9. Как проверено

- На базе новые test-ы пунктов 1–4 красные, с исправлением зелёные. Новые test-ы прошли по десять раз.
- 99 файлов test-ов тронутых модулей и их соседей, typecheck, eslint изменённых файлов, `check-feature-docs`, `check-personal` — exit 0.
- 16 mutant-ов, все красные. gate fast, e2e и окно Electron не запускались.

## Проверить себя

### 1. Почему при Force stop метод ничего не отправляет в цикл?
Ответ: шаг Force stop уже стоит в очереди за этим шагом и сам закончит Run со своей причиной.
Строки: `src/main/autopilot/run.ts:3539-3545`

### 2. Почему свой Delete комментария, который ждал переноса, не даёт toast-а?
Ответ: пока изменение этого окна идёт, `own` больше нуля, и эффект ничего не делает; потом перенос снимает сам Delete.
Строки: `src/renderer/pr-review/review-comments.tsx:548-551`

### 3. Что станет с главой, если `Repo:` её Ticket-а называет clone без GitHub?
Ответ: PR не читается ни в каком репозитории, глава не готова, и причина называет этот clone.
Строки: `src/main/stories/by-button.ts:452-454`

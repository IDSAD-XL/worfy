# Code story — worfy-polish 360: Предложение собрать reviewer уходит, когда reviewer уже собирают из Project settings

Kind: pr · Epic: worfy-polish · Ticket: 360 · PR: - · Language: ru

## 1. Что было не так

«Build» в Project settings запускал Session генератора, а toast с предложением собрать reviewer оставался. Его «Build» запускал вторую Session.

- Требование: [Что происходит](../issues/360-предложение-reviewer-уходит-после-build-в-settings.md#что-происходит)

## 2. main говорит окнам, что reviewer собирают

Code: `src/main/ipc/projects.ts:602-609` · key lines: 605, 607

```ts
  defineHandler(projectsReviewerBuild, async ({ id, refresh }) => {
    const { sharedLauncher } = await import('./actions')
    const projectId = store.get(id).id
    const { nodeId, sessionId } = sharedLauncher().buildTeamReviewer(projectId, { refresh: refresh === true })
    // The offer still on screen in a window would start a second Session (worfy-polish ticket 360).
    toEveryWindow((client) => emit(client, projectsReviewerBuilding, { projectId }))
    return { nodeId, sessionId }
  }),
```

- Что делает: после запуска Session посылает всем окнам событие с id Project-а.
- Почему здесь: о сборке из любого места знает только main; отдельное событие выбрано потому, что окно старой версии приняло бы новое поле в `projects.reviewer.offer` за новое предложение.
- Без него: второе окно держит toast, и его «Build» запускает вторую Session.
- Требование: [Что делаем](../issues/360-предложение-reviewer-уходит-после-build-в-settings.md#что-делаем)
- Риски и пробелы test-ов: если «Build» нажать в двух окнах одновременно, до прихода события, Session будет две.

## 3. Предложение закрывается без «Later»

Code: `src/renderer/projects/review-offer.ts:120-123` · key lines: 121, 122

```ts
export function closeReviewOffer(projectId: string): void {
  answeredElsewhere.add(projectId)
  dismissToast(reviewOfferKey(projectId))
}
```

- Что делает: помечает, что ответ дан в другом месте, и убирает toast.
- Почему здесь: `review-offer.ts` назван в «Где в коде»; той же дорогой закрывался toast по ответу «Later» из другого окна.
- Без него: закрытие toast-а записало бы «Later», и предложение больше не появилось бы никогда.
- Требование: [Что делаем](../issues/360-предложение-reviewer-уходит-после-build-в-settings.md#что-делаем)
- Риски и пробелы test-ов: не записано

## 4. Окно settings не ждёт события

Code: `src/renderer/shell/ProjectSettings.tsx:799-802` · key lines: 801, 802

```ts
    // The other windows close their offer by main's event; this one does not wait for it, and an older main on a Linked
    // machine sends none. A Project of another Machine than the window's has no offer here.
    if (machine === undefined || machine === windowMachine()) closeReviewOffer(projectId)
    if (!onBuilt()) setStarted(true)
```

- Что делает: закрывает toast этого окна сразу после удачной сборки, если settings открыты для Project-а Machine этого окна.
- Почему здесь: `ProjectSettings.tsx` назван в «Где в коде»; main старой версии на Linked machine события не посылает.
- Без него: в окне, подключённом к старой версии worfy, toast остался бы.
- Требование: [Что делаем](../issues/360-предложение-reviewer-уходит-после-build-в-settings.md#что-делаем)
- Риски и пробелы test-ов: id Project-а может совпасть на двух Machine, поэтому чужая Machine toast не закрывает.

## 5. Что сознательно не меняли

- Напоминание «Update your team reviewer?» остаётся после «Update» в settings: ticket говорит только о предложении.

## 6. Как проверено

- Test-ы `review-offer-toast`, `project-settings-shell` и contract `projects` — exit 0, с `--repeats 9` тоже.
- 5 mutant-ов, все красные. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему закрыть toast обычным `dismissToast` нельзя?
Ответ: закрытие без «Build» записывается как «Later», и предложение больше не появится.
Строки: `src/renderer/projects/review-offer.ts:120-123`

### 2. Сборка отклонена. Что увидят окна?
Ответ: ничего нового: событие посылается только после запуска Session, поэтому toast на месте.
Строки: `src/main/ipc/projects.ts:602-609`

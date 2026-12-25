# Code story — worfy-polish 467: «Add project» в окне Linked machine переживает обрыв связи

Kind: pr · Epic: worfy-polish · Ticket: 467 · PR: - · Language: ru

## 1. Что было не так

Окно на Linked machine после обрыва дольше 10 s загружается заново. Шаги «Add project» жили только в памяти окна, и диалог пропадал: Session дописывала черновик невидимо, правки формы терялись, а начатая запись могла добавить Project без единого слова.

- Требование: [Что происходит и что делаем](../issues/467-add-project-survives-a-cut-link.md#что-происходит-и-что-делаем)

## 2. Где стоял диалог, помнит само окно

Code: `src/renderer/projects/connect-progress.ts:78-85` · key lines: 80, 81

```ts
export function keptAddProject(window: string | null): KeptAddProject | null {
  try {
    const kept = addProjectSchema.safeParse(JSON.parse(globalThis.sessionStorage.getItem(KEY) ?? 'null'))
    return kept.success && kept.data.window === window ? kept.data : null
  } catch {
    return null
  }
}
```

- Что делает: читает из `sessionStorage` запись диалога, проверяет её форму и отдаёт только окну той же Machine. Запись другой формы пропускается.
- Почему здесь: ticket просит `sessionStorage` окна и условие «в окне той же Machine».
- Без него: диалог терялся бы с загрузкой страницы или открылся бы в окне другой Machine.
- Требование: [Что происходит и что делаем](../issues/467-add-project-survives-a-cut-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `sessionStorage` в test-ах от jsdom; окно Electron не запускалось.

## 3. После загрузки диалог открывается снова

Code: `src/renderer/shell/sidebar/ProjectsSection.tsx:648-657` · key lines: 648, 651, 655

```tsx
    const kept = keptAddProject(windowMachine())
    if (kept !== null) {
      const { machine, machineName, folder, harnessHome, vendorAccounts, progress } = kept
      setConnecting({ turn, machine, machineName, folder, harnessHome, vendorAccounts, saved: progress })
    }
    return () => {
      turn += 1
      useProjectWindows.setState(CLOSED)
    }
  }, [])
```

- Что делает: при появлении оболочки берёт запись и открывает диалог с `saved`. Уход оболочки закрывает окна, но запись не трогает: её стирает только `setConnecting(undefined)`, то есть закрытие или добавленный Project.
- Почему здесь: файл назван в ticket-е; окнами «Add project» владеет `ProjectWindows` (ticket 400).
- Без него: запись лежала бы в окне, а диалога бы не было.
- Требование: [Что происходит и что делаем](../issues/467-add-project-survives-a-cut-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: диалог, который упал в render, стирает свою запись (`onError` в `AppShell.tsx`): иначе он падал бы после каждого Reload.

## 4. Тот же черновик и та же запись

Code: `src/renderer/projects/ConnectProject.tsx:470-479` · key lines: 472, 473, 476, 478

```tsx
  const goOn = useEffectEvent((): void => {
    if (saved === undefined) return
    if (saved.writeId !== null) void askWrite(saved.writeId)
    const draftId = draftOf(saved.step)
    if (draftId === undefined) return
    // A Stop the cut may have taken away.
    if (saved.step.kind === 'drafting' && saved.step.stopping) void call('projects.connect.stop', { draftId })
    const reason = `${otherName} does not know this draft any more: worfy was started again there, or never got it. "Try again" writes a new one.`
    void draftEnds(draftId, followDraft(draftId), () => setStep({ kind: 'failed', reason, issues: [] }))
  })
```

- Что делает: спрашивает конец записи и конец черновика по их прежним id. Stop, нажатый до загрузки, повторяется. Если черновика там не знают, диалог говорит об этом, а новый начинает только «Try again».
- Почему здесь: пункты 2 и 4 ticket-а; способ `follow` взят у ticket-а 435.
- Без него: черновик писала бы вторая Session, или диалог остался бы на «Running…» навсегда.
- Требование: [Что происходит и что делаем](../issues/467-add-project-survives-a-cut-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: последнее действие Session по новому соединению не приходит: до конца черновика видна строка «Asking for the draft…».

## 5. Чем кончилась запись, если worfy там перезапущен

Code: `src/renderer/projects/ConnectProject.tsx:407-413` · key lines: 409, 410, 412

```tsx
  const endOfWrite = async (id: string): Promise<WriteAnswer | null> => {
    const result = await followed(followWrite(id), () => followWrite(id), () => true)
    if (!result.ok || result.value.status !== 'unknown') return result
    const inspected = await call('projects.connect.inspect', { path: folder.root, ...(vendorAccounts === undefined ? {} : { vendorAccounts }) })
    if (!inspected.ok) return LINK_UNREACHABLE.test(inspected.error) ? inspected : result
    return inspected.value.status === 'new' ? null : { ok: true, value: inspected.value }
  }
```

- Что делает: на `unknown` спрашивает Harness той Machine о папке. Папку, которую он знает, первый шаг «Add project» ставит в список, и Project открывается. `null` значит, что ничего не записано.
- Почему здесь: пункт 4 ticket-а: сначала узнать конец, потом писать; Project добавлен — сказать и открыть.
- Без него: после перезапуска диалог не отличал бы готовую запись от пропавшей, и «Connect» писал бы поверх готовой.
- Требование: [Что происходит и что делаем](../issues/467-add-project-survives-a-cut-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если нет и ответа Harness-а, диалог говорит, что конец не известен, и просит посмотреть список Projects.

## 6. Аккаунт и Finish не сбрасываются

Code: `src/renderer/projects/ConnectProject.tsx:369-383` · key lines: 374, 375, 380

```tsx
  const chooseAccount = (choice: GithubChoice): void => {
    if (draft === null) return
    let next = withGithubAccount(draft, choice)
    // While the accounts are read the choice is the step's own, no edit, unless the person picked an account before.
    if (!readingAccounts) {
      answerByEdit()
      setPicked(choice.account)
      setOwnFinish(null)
      setMessage(null)
    } else {
      if (drafted !== null && accountOf(draft) === accountOf(drafted)) setDrafted(withGithubAccount(drafted, choice))
      if (ownFinish !== null && ownFinish.account === choice.account) next = withGithubAccount(draft, ownFinish)
    }
    setDraft(next)
    void check(next)
```

- Что делает: выбор человека запоминается отдельно от черновика: аккаунт и Finish, выбранный для этого аккаунта. Чтение аккаунтов gh ставит Finish аккаунта, но выбранный человеком для того же аккаунта оставляет.
- Почему здесь: пункт 3 ticket-а: изменённые поля остаются на месте; шаг аккаунта при каждом чтении ставит свой Finish.
- Без него: чтение без ответа стирало бы аккаунт в черновике, и следующая загрузка принимала бы это за «No account». Finish заменялся бы тем, что разрешает аккаунт.
- Требование: [Что происходит и что делаем](../issues/467-add-project-survives-a-cut-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пока gh не ответил, форма стоит без аккаунта и с local-green и говорит об этом; следующий ответ возвращает выбор.

## 7. Что сознательно не меняли

- `src/main/ipc/projects.ts` и `src/main/projects/connect.ts`: `follow` и `projects.connect.inspect` там уже есть.
- `useProjects.ts`: окно загружается заново, как и раньше.
- Шаги до диалога (Machine, аккаунты, папка) начинаются сначала: терять там нечего.

- Требование: [Где в коде](../issues/467-add-project-survives-a-cut-link.md#где-в-коде)

## 8. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9` на четырёх изменённых файлах test-ов: exit 0. Девять из десяти новых test-ов поверх настоящего соединения красные без исправления; десятый (закрытый диалог не возвращается) держат mutant-ы.
- `node scripts/vitest-electron.mjs` на 143 файлах test-ов затронутых модулей: 142 зелёных. Одиннадцать test-ов `test/unit/add-project-machine.test.tsx` были красные, потому что делили `sessionStorage` одного окна; после очистки между test-ами файл зелёный: exit 0.
- `pnpm typecheck` и eslint на изменённых файлах: exit 0. 28 mutant-ов красные, после review ещё 12.

- Требование: [Готово, когда](../issues/467-add-project-survives-a-cut-link.md#готово-когда)

## Проверить себя

### 1. Связь оборвалась дважды за один черновик. Сколько Session работает и почему?
Ответ: одна. После каждой загрузки диалог спрашивает конец того же id и сам новый черновик не начинает.
Строки: `src/renderer/projects/ConnectProject.tsx:473-479`

### 2. worfy на той Machine перезапущен сразу после записи. Почему Project не записывается второй раз?
Ответ: на `unknown` диалог спрашивает Harness о папке; известная папка даёт `added`, и новой записи нет.
Строки: `src/renderer/projects/ConnectProject.tsx:407-413`

### 3. Почему уход оболочки не стирает запись диалога, а закрытие стирает?
Ответ: уход ставит `CLOSED` прямо в store, минуя `setConnecting`, который и забывает запись. Поэтому после ошибки страницы диалог возвращается.
Строки: `src/renderer/shell/sidebar/ProjectsSection.tsx:654-657`

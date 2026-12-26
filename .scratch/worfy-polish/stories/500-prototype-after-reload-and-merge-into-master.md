# Code story — worfy-polish 500: Prototype после перезагрузки окна и локальный merge в ветку, которая не main

Kind: pr · Epic: worfy-polish · Ticket: 500 · PR: - · Language: ru

## 1. Что было не так

main забывал viewer prototype только вместе с окном. При перезагрузке окно остаётся, поэтому viewer прежней страницы жил дальше. Prototype с Linked machine, открытый снова, показывал старую копию, а Esc внутри страницы уходил к viewer-у, которого на экране уже нет. Отдельно: Run history искала локальный merge Ticket-а без PR только в `main`, и в Project-е с `master` Ticket стоял на «Gate & merge».

- Требование: [Что происходит и что делаем](../issues/500-prototype-after-reload-and-merge-into-master.md#что-происходит-и-что-делаем)

## 2. Viewer-ы уходят вместе со страницей

Code: `src/main/results/prototype-viewer.ts:277-288` · key lines: 278, 280, 281, 284

```ts
  private watch(host: ViewerHost): number {
    if (!this.left.has(host)) {
      this.left.set(host, 0)
      const leave = (): void => {
        this.left.set(host, (this.left.get(host) ?? 0) + 1)
        for (const each of [...this.open.values()]) if (each.host === host) this.forget(each)
      }
      host.once('destroyed', leave)
      onNewDocument(host, leave)
    }
    return this.left.get(host) ?? 0
  }
```

- Что делает: один раз на окно ставит два слушателя: окно закрыто, в окне новый документ. Оба забывают viewer-ы этого окна и удаляют их копии. Возвращает номер страницы, которая в окне сейчас.
- Почему здесь: ticket называет `keep()` этого файла и `onNewDocument`, как в `src/main/cards/ask.ts`. Слушатели перенесены из `keep()` в начало `show`, чтобы перезагрузка была видна и во время скачивания.
- Без него: по прежнему адресу отдавалась бы старая копия, а новая страница досталась бы старому viewer-у вместе с его Esc.
- Требование: [Что происходит и что делаем](../issues/500-prototype-after-reload-and-merge-into-master.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: окно в test-ах поддельное, событие `did-navigate` приходит от test-а; в настоящем Electron не смотрели. Упавшая страница окна (`render-process-gone`) сама viewer-ы не снимает, их снимает следующая загрузка.

## 3. Prototype, который ещё в пути

Code: `src/main/results/prototype-viewer.ts:291-293` · key lines: 292

```ts
  private pageLeft(host: ViewerHost, page: number): boolean {
    return host.isDestroyed() || this.left.get(host) !== page
  }
```

- Что делает: говорит, что страница, просившая prototype, уже ушла: окно закрыто или номер страницы другой. Тогда `show` удаляет копию и отказывает.
- Почему здесь: в ticket-е этого случая нет, его добавил этот PR: скачивание с Linked machine идёт заметное время.
- Без него: viewer появился бы после перезагрузки без страницы, которая его закроет, и его копия отдавалась бы до закрытия окна.
- Требование: [Что происходит и что делаем](../issues/500-prototype-after-reload-and-merge-into-master.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверены оба пути: prototype темы и prototype из материалов Epic-а.

## 4. Отдаётся самая новая копия

Code: `src/main/results/prototype-viewer.ts:340-347` · key lines: 341, 344

```ts
  page(address: PrototypeAddress): SnapshotPrototypePage | null {
    for (const { serves } of [...this.open.values()].reverse()) {
      if (serves.kind !== 'topic') continue
      const { page } = serves
      if (page.projectLabel === address.projectLabel && (page.machineLabel ?? null) === address.machineLabel && page.topic === address.topic && serves.file === address.file) return page
    }
    return null
  }
```

- Что делает: идёт по открытым viewer-ам от последнего к первому и берёт первый с этим адресом. Условие совпадения адреса прежнее.
- Почему здесь: ticket просит отдавать самую новую копию. У prototype темы адрес не называет viewer, поэтому у двух окон он один.
- Без него: второй viewer получал бы копию первого.
- Требование: [Что происходит и что делаем](../issues/500-prototype-after-reload-and-merge-into-master.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: новая — та, что пришла последней. Если первое скачивание кончилось позже второго, новой считается копия первого.

## 5. Имя ветки из Profile-а

Code: `src/main/ipc/runs.ts:89-90` · key lines: 90

```ts
  const { name, mode, finish, mainBranch, pipeline, pipelineReason } = read.profile
  return { name, mode, finish, mainBranch: mainBranchName(mainBranch), pipeline, ...accounts, crossMachineGate, reason: pipelineReason }
```

- Что делает: `RunProfile` получает имя главной ветки: `worktree.base` без `origin/`, а без него `main`.
- Почему здесь: ticket называет `mainBranchName` и `RunProfile`. Само поле читает `readPipelineProfile` из того же ответа `bin/profile`, лишнего запуска нет.
- Без него: `origin/master` ушёл бы в git как имя локальной ветки, и merge не нашёлся бы.
- Требование: [Что происходит и что делаем](../issues/500-prototype-after-reload-and-merge-into-master.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Profile не прочитан: поля нет, ищем в `main`, как раньше.

## 6. Merge ищется в этой ветке

Code: `src/main/flight-recorder/service.ts:615-615` · key lines: 615

```ts
      local = await readLocalVerdicts({ repo: root, tickets: localTickets, marksFile: inFile && profile.name !== null ? { harnessHome: this.options.harnessHome, project: profile.name } : null, mainBranch: profile.mainBranch, git: this.git })
```

- Что делает: передаёт имя ветки читателю локальных вердиктов. То же сделано в `src/main/flight-recorder/ticket-path-reader.ts`.
- Почему здесь: ticket называет этот вызов; второй вызов нашёлся, когда по просьбе ticket-а смотрели остальные.
- Без него: Ticket, влитый в `master`, стоял бы на «Gate & merge», пока не станет `done`.
- Требование: [Что происходит и что делаем](../issues/500-prototype-after-reload-and-merge-into-master.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test идёт на настоящем репозитории git с веткой `master`; `gh` не зовётся.

## 7. Что сознательно не меняли

- Какой адрес может подключиться и какой файл отдаётся: проверки прежние.
- `src/main/epic/pdf-viewer.ts`: после перезагрузки байты PDF остаются в памяти до закрытия окна, но адрес у каждого открытия свой, старую версию увидеть нельзя.
- `src/main/work-track/ticket-status.ts` начинает с `origin/main`; файла нет в списке ticket-а.

## 8. Как проверено

- Новые test-ы красные без исправления и зелёные с ним, по десять раз — exit 0.
- 52 файла test-ов тронутых модулей, `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`, `check-personal` — exit 0.
- 10 mutant-ов, все красные. gate fast, e2e и окно Electron не запускались.

## Проверить себя

### 1. Почему слушатель `destroyed` не замечал перезагрузку окна?
Ответ: при перезагрузке web contents остаётся тем же, меняется только документ; о нём говорит `onNewDocument`.
Строки: `src/main/results/prototype-viewer.ts:277-288`

### 2. Зачем `show` сравнивает номер страницы, если viewer-ы уже забыты при перезагрузке?
Ответ: prototype в пути ещё не viewer, забывать нечего. Без сравнения он стал бы открытым после перезагрузки, и закрыть его было бы некому.
Строки: `src/main/results/prototype-viewer.ts:291-293`

### 3. Что увидит первое окно, если второе с тем же prototype закрыли?
Ответ: снова свою копию: запись второго удалена, и последней с этим адресом остаётся запись первого.
Строки: `src/main/results/prototype-viewer.ts:340-347`

# Code story — worfy-polish 313: «Remove project…» работает и тогда, когда папку перенесли или удалили

Kind: pr · Epic: worfy-polish · Ticket: 313 · PR: - · Language: ru

## 1. Что было не так

worfy узнавал Profile Project-а у `bin/profile`, а тот запускается в самой папке. Папки нет — старт кончается `ENOENT`, и
«Remove project…» отказывал. Profile и запись в gate registry оставались, и имя было занято навсегда.

- Требование: [Что происходит](../issues/313-remove-project-когда-папки-уже-нет.md#что-происходит)

## 2. Путь сравнивается и тогда, когда папки уже нет

Code: `src/main/projects/missing-folder.ts:46-60` · key lines: 54

```ts
export function placeOf(path: string): string {
  const full = resolve(path)
  const missing: string[] = []
  for (let at = full; ; at = dirname(at)) {
    try {
      const real = realpathOnDisk(at)
      const [first, ...below] = missing
      if (first === undefined) return real
      return join(real, ignoresCase(real) ? first.toLowerCase() : first, ...below)
    } catch {
      if (dirname(at) === at) return full
      missing.unshift(basename(at))
    }
  }
}
```

- Что делает: раскрывает ссылки в той части пути, что ещё есть, и дописывает пропавшие имена. Первое из них приводит к нижнему регистру, если папка, где оно лежало, регистр не различает.
- Почему здесь: `src/main/projects/remove.ts` назван в «Где в коде», это его новый помощник; почему отдельным файлом — не записано.
- Без него: запись registry через ссылку или в другом регистре не совпала бы с путём Project-а, и удаление отказывало бы.
- Требование: [Что делаем](../issues/313-remove-project-когда-папки-уже-нет.md#что-делаем)
- Риски и пробелы test-ов: диск, который различает регистр, проверяет только Linux в CI. Имена глубже первого пропавшего сравниваются точно: в худшем случае это отказ.

## 3. Какой Profile у этого пути

Code: `src/main/projects/missing-folder.ts:71-90` · key lines: 77, 83, 90

```ts
  const owned = entries.map(({ match, profile }) => ({ at: placeOf(match).normalize('NFC'), profile: typeof profile === 'string' && profile !== '' ? profile : null }))
  const names = (some: typeof owned): (string | null)[] => [...new Set(some.map(({ profile }) => profile))]

  const covering = owned.filter(({ at }) => isInsidePath(root, at))
  if (covering.length > 0) {
    const nearest = Math.max(...covering.map(({ at }) => at.length))
    return names(covering.filter(({ at }) => at.length === nearest))
  }

  const inside = names(owned.filter(({ at }) => isInsidePath(at, root)))
  // Repositories of several Profiles in it, or of none: no Profile has the folder itself.
  if (inside.length !== 1 || inside[0] === null) return []
  const places = owned.filter(({ profile }) => profile === inside[0]).map(({ at }) => at)
  if (places.some((at) => !isInsidePath(at, root))) return []
  const common = places.reduce((folder, at) => {
    let shared = folder
    while (!isInsidePath(at, shared)) shared = dirname(shared)
    return shared
  })
  return isInsidePath(root, common) ? inside : []
```

- Что делает: берёт ближайшую запись самой папки или выше неё. Если таких нет, берёт Profile над несколькими репозиториями, только когда это их общая папка. Запись без Profile-а учитывается, как у `bin/profile`.
- Почему здесь: правила те же, что у `bin/profile` для папки, которая на месте.
- Без него: Profile одинокого репозитория внутри пропавшей папки сошёл бы за её собственный, а запись без Profile-а рядом осталась бы незамеченной.
- Требование: [Что делаем](../issues/313-remove-project-когда-папки-уже-нет.md#что-делаем)
- Риски и пробелы test-ов: правила повторяют `bin/profile` на TypeScript; если они изменятся там, здесь их нужно менять отдельно.

## 4. Не один Profile — отказ

Code: `src/main/projects/remove.ts:154-166` · key lines: 156, 159, 162

```ts
  const names = profilesOfPath(entries, path)
  const [profile, ...others] = names.filter((name) => name !== null)
  if (names.includes(null)) {
    throw new Error(`The folder ${path} is not there, and an entry of the gate registry of this Machine for this path names no Profile, so worfy cannot tell which one is this Project's. Nothing was removed. Name the Profile in that entry of gate/config.json of the Harness, or take the entry out, then try again. ${LIST_ONLY}`)
  }
  if (profile === undefined) {
    throw new Error(`The folder ${path} is not there, and no Profile in the gate registry of this Machine has this path. Nothing was removed. If the folder is on a disk that is not connected, connect it and try again. ${LIST_ONLY}`)
  }
  if (others.length > 0) {
    throw new Error(
      `The folder ${path} is not there, and several Profiles in the gate registry of this Machine have this path: ${[profile, ...others].join(', ')}. worfy cannot tell which one is this Project's, so nothing was removed. Leave the path to one of them in gate/config.json of the Harness, then try again. ${LIST_ONLY}`,
    )
  }
```

- Что делает: дальше проходит ровно один Profile, и только если ни одна из ближайших записей не осталась без Profile-а; иначе текст называет причину и что делать.
- Почему здесь: файл назван в «Где в коде»; это до остановки Orchestrator-а и закрытия Session-ов.
- Без него: из двух Profile-ов с одним путём удалился бы первый в registry.
- Требование: [Готово, когда](../issues/313-remove-project-когда-папки-уже-нет.md#готово-когда)
- Риски и пробелы test-ов: чтобы исправить двойную запись, человек правит `gate/config.json` руками, worfy этого не делает.

## 5. Удаляется только то, что показал диалог

Code: `src/main/projects/remove.ts:312-318` · key lines: 313, 314, 316

```ts
  if (now.status === 'refused') return now.reason
  if (now.folderMissing !== confirmed.folderMissing) return `The folder ${path} ${now.folderMissing ? 'is not there any more' : 'is there again'}: this changed after the dialog was opened. ${ASK_AGAIN}`
  if (now.profile !== confirmed.profile) return `The Project has the Profile ${now.profile} now, and the dialog showed ${confirmed.profile}. ${ASK_AGAIN}`
  const listed = (paths: readonly string[]): string => [...paths].sort().join(', ')
  if (listed(now.paths) !== listed(confirmed.paths)) return `The gate registry has the Profile ${now.profile} for ${listed(now.paths)} now, and the dialog showed ${listed(confirmed.paths)}. ${ASK_AGAIN}`
  return null
}
```

- Что делает: сравнивает то, что диалог показал человеку, с тем, что main видит сейчас: есть ли папка, какой Profile и какие у него пути в registry.
- Почему здесь: Ticket требует «да» и предупреждения о диске; main смотрит на диск заново, когда «да» уже сказано.
- Без него: диск отключили при открытом диалоге, и Profile удалился бы без слов о пропавшей папке.
- Требование: [Что делаем](../issues/313-remove-project-когда-папки-уже-нет.md#что-делаем)
- Риски и пробелы test-ов: проверка действует и для Project-а, чья папка на месте. После такого отказа диалог нужно открыть заново.

## 6. Последний взгляд перед скриптом

Code: `src/main/projects/remove.ts:350-352` · key lines: 351, 352

```ts
    // Closing the Sessions takes a while: a disk may have come or gone meanwhile, or the registry been changed.
    const changedMeanwhile = changedSince(confirmed, await removalPreview(deps, id), project.path)
    if (changedMeanwhile !== null) return { status: 'refused', reason: changedMeanwhile, workflowFolder: null }
```

- Что делает: когда Session-ы уже закрыты, заново собирает всё, что показал диалог, и не запускает `project-connect`, если что-то изменилось.
- Почему здесь: дальше идёт сам запуск `project-connect --remove`.
- Без него: папка, которая вернулась или пропала за время закрытия Session-ов, или запись, переписанная на другую папку, не остановили бы удаление.
- Требование: [Что делаем](../issues/313-remove-project-когда-папки-уже-нет.md#что-делаем)
- Риски и пробелы test-ов: Orchestrator и Session-ы к этому моменту уже закрыты; удаления при этом нет. Между этим взглядом и чтением registry самим скриптом остаётся короткий промежуток.

## 7. Диалог говорит о пропавшей папке

Code: `src/renderer/projects/RemoveProject.tsx:158-163` · key lines: 160, 161

```tsx
            {ready.folderMissing ? (
              <p role="alert" style={styles.error} data-testid="remove-project-missing">
                The folder {project.path} is not there: it was moved or deleted, or it is on a disk that is not connected, which looks the same. If it is on such a disk, connect the
                disk first: the Project may need no removal. worfy found the Profile by this path in the gate registry.
              </p>
            ) : null}
```

- Что делает: над списком того, что уйдёт, говорит, что папки нет и что неподключённый диск выглядит так же.
- Почему здесь: этот диалог и спрашивает «да».
- Без него: человек с отключённым диском удалил бы Profile, думая, что папка пропала.
- Требование: [Что делаем](../issues/313-remove-project-когда-папки-уже-нет.md#что-делаем)
- Риски и пробелы test-ов: проверен test-ом компонента, в собранном приложении не смотрели.

## 8. Что сознательно не меняли

- `harness/bin/project-connect`: `--remove` работает по имени Profile-а, папка ему не нужна.
- Правила Workflow folder: с Ticket-ами внутри — отказ, выбранная человеком папка остаётся.
- На старом месте оставили ссылку на новое: папка «есть», и ответ даёт `bin/profile`, как раньше.

## 9. Как проверено

- `test/contract/projects-remove.test.ts` на настоящих `bin/profile` и `bin/project-connect` во временном Harness home. На прежнем `remove.ts` 12 новых test-ов красные, exit 1. На новом коде с `--repeats 9` exit 0.
- 17 mutant-ов до review и 19 после него, все красные; среди них чужой Profile: первый из двух, одинокий репозиторий внутри, папка с репозиториями нескольких Profile-ов.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Папки `/mono` нет, а в registry есть только `/mono/packages/inner`. Почему это отказ?
Ответ: одинокий репозиторий внутри — свой Project. Общей папкой `/mono` стала бы, только если бы Profile держал в ней несколько репозиториев.
Строки: `src/main/projects/missing-folder.ts:74-90`

### 2. Диск отключили, пока диалог был открыт. Что произойдёт после «да»?
Ответ: main увидит, что папки нет, а диалог показывал её на месте, и откажет до закрытия Session-ов.
Строки: `src/main/projects/remove.ts:312-318`

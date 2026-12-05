# Code story — worfy-project-panel 06: Вкладка Context — Instructions и Claude memory

Kind: pr · Epic: worfy-project-panel · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

У панели Project-а были вкладки Work и Session. Claude memory показывали только Settings, а списка файлов, которые
читают агенты Project-а, в worfy не было совсем: чтобы увидеть, что Orchestrator прочёл в CLAUDE.md или в `rules.md`
Profile-а, приходилось искать файлы руками.

- Требование: [Что происходит](../issues/06-context-instructions-и-claude-memory.md#что-происходит)

## 2. Список строит main и ничего не выдумывает

Code: `src/main/projects/instructions.ts:47-83` · key lines: 48, 49, 51, 52, 53, 54, 55, 69, 81

```ts
function places({ repos, claudeConfig, profileDir, harness }: InstructionPlaces): Place[] {
  const inRepos = (kind: 'repository' | 'agents', name: string): Place[] => repos.map((repo) => ({ id: `${kind}:${repo.path}`, kind, name, from: `Repository ${repo.name}`, path: join(repo.path, name) }))
  const rules = harness.pluginDir === null ? '' : join(harness.pluginDir, 'hooks', 'rules')
  return [
    ...inRepos('repository', 'CLAUDE.md'),
    { id: 'personal', kind: 'personal', name: 'CLAUDE.md', from: 'Your Claude home', path: join(claudeConfig, 'CLAUDE.md') },
    ...inRepos('agents', 'AGENTS.md'),
    ...(profileDir === null ? [] : [{ id: 'profile', kind: 'profile' as const, name: 'rules.md', from: 'The Profile of the Project', path: join(profileDir, 'rules.md') }]),
    ...(harness.pluginDir === null
      ? []
      : [
          { id: 'harness:common', kind: 'harness' as const, name: 'common.md', from: 'Harness rules for every agent', path: join(rules, 'common.md') },
          { id: 'harness:orchestrator', kind: 'harness' as const, name: 'orchestrator.md', from: 'Harness rules for the Orchestrator', path: join(rules, 'orchestrator.md') },
          { id: 'harness:user', kind: 'harness' as const, name: 'rules.md', from: 'Your own Harness rules', path: join(harness.harnessHome, 'user', 'rules.md') },
        ]),
  ]
}

/** The size of the regular file at `path`, links followed; null when there is none. */
async function sizeOf(path: string): Promise<number | null> {
  try {
    const info = await stat(path)
    return info.isFile() ? info.size : null
  } catch {
    return null
  }
}

/** The Instructions of the Project at `where`: the files that are there, in the order above. */
export async function listInstructions(where: InstructionPlaces): Promise<InstructionFile[]> {
  const all = places(where)
  const sizes = await Promise.all(all.map((place) => sizeOf(place.path)))
  return all.flatMap((place, index) => {
    const size = sizes[index]
    return size === null || size === undefined ? [] : [{ ...place, size }]
  })
}
```

- Что делает: перечисляет все места, где файл может быть, в порядке spec-а (CLAUDE.md репозиториев, личный CLAUDE.md,
  AGENTS.md, `rules.md` Profile-а, правила Harness-а), и оставляет только те, где `stat` нашёл обычный файл. У каждой
  строки — устойчивый id, откуда она и размер. Пишет он только `stat`: ни одного вызова записи.
- Почему здесь: Ticket называет `src/main/projects/instructions.ts` и говорит «список строит main; файлы только
  читаются». Какие именно файлы Harness-а считать его правилами, не записано: выбор этого Ticket-а (`common.md`,
  `orchestrator.md` плагина и личный `user/rules.md`), назван в «Итог».
- Без него: окно должно было бы само ходить по папкам вне Project-а, а отсутствующий файл попадал бы в список пустой
  строкой.
- Требование: [Что строить](../issues/06-context-instructions-и-claude-memory.md#что-строить)
- Риски и пробелы test-ов: test идёт по папкам-fixture; папку плагина даёт `sessionHarnessPlugin` с подменённой копией
  сборки. Что Claude Code действительно читает именно эти файлы, test не проверяет — это записано в spec-е, не в коде.

## 3. Open — по id, и только Markdown

Code: `src/main/projects/instructions.ts:90-96` · key lines: 91, 92, 93, 94

```ts
export async function openableInstruction(where: InstructionPlaces, id: string): Promise<string> {
  const file = (await listInstructions(where)).find((each) => each.id === id)
  if (file === undefined) throw new Error(`${id} is not one of the Instructions of the Project`)
  const real = await realpath(file.path)
  if (extname(real).toLowerCase() !== '.md') throw new Error(`${file.path} is not a Markdown file: it links to ${real}`)
  return real
}
```

- Что делает: строит список заново и ищет файл по id из окна; путь из окна не принимается вовсе. После `realpath`
  требует расширение `.md`: AGENTS.md может оказаться ссылкой на `.app`, и щелчок Open не должен запускать программу.
- Почему здесь: Ticket требует «Open» у каждого файла; почему не `shell.openInEditor` — тот отказывает в пути вне
  Project-а, а личный CLAUDE.md, Profile и Harness лежат вне него (`src/shared/ipc/shell.ts`). Правило «только
  Markdown» — выбор этого Ticket-а по образцу запрета запуска в `shell.openInEditor`.
- Без него: окно (или чужой код в нём) могло бы открыть любой путь машины через канал Instructions.
- Требование: [Что строить](../issues/06-context-instructions-и-claude-memory.md#что-строить)
- Риски и пробелы test-ов: сам `shell.openPath` в test-е подменён; что macOS откроет `.md` в редакторе, а не в другой
  программе, зависит от настроек системы.

## 4. Отказ системы не теряется

Code: `src/main/ipc/project-instructions.ts:22-33` · key lines: 24, 27, 28, 29

```ts
export function projectInstructionsHandlers(deps: ProjectInstructionsDeps): HandlerModule {
  return [
    defineHandler(projectInstructionsList, async ({ projectId }) => ({ files: await listInstructions(await deps.places(projectId)) })),

    defineHandler(projectInstructionsOpen, async ({ projectId, id }) => {
      const path = await openableInstruction(await deps.places(projectId), id)
      const refused = await deps.openFile(path)
      if (refused !== '') throw new Error(refused)
      return { path }
    }),
  ] satisfies HandlerModule
}
```

- Что делает: два канала `local`. `shell.openPath` возвращает пустую строку при успехе и текст ошибки иначе —
  обработчик превращает текст в отказ, и окно пишет его под списком.
- Почему здесь: Ticket разрешает канал в `src/shared/ipc/projects.ts` «или свой новый»; выбран свой домен
  `projectInstructions`, обработчик — по правилу ADR-0006 (файл домена в `src/main/ipc/`). `local` — потому что
  «Claude memory и содержимое Instructions — только на своей Machine» (spec, «Права»).
- Без него: Open без программы для `.md` молча ничего бы не делал.
- Требование: [Что строить](../issues/06-context-instructions-и-claude-memory.md#что-строить)
- Риски и пробелы test-ов: настоящий `shell.openPath` в test-ах подменён.

## 5. Места файлов — те, что видят Session-ы

Code: `src/main/ipc/project-instructions.ts:46-50` · key lines: 47, 48, 50

```ts
  const root = projectStore().get(projectId).path
  const [repos, profile] = await Promise.all([appRepos(projectId), readProfileFolder({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined })])
  const harness = currentHarness()
  // The rules of the plugin Sessions load, not of an installed copy: the copy of this build (ADR-0049).
  return { repos, claudeConfig: claudeConfigDir(), profileDir: profile.dir, harness: { pluginDir: sessionHarnessPlugin(harness.kind), harnessHome: harness.harnessHome } }
```

- Что делает: собирает места для списка. Репозитории — как у Claude memory. Папку Profile-а спрашивает `bin/profile` по
  корню Project-а. Личный CLAUDE.md берётся из папки конфигурации Claude Code (`CLAUDE_CONFIG_DIR`), а не из Claude
  home. Папку правил Harness-а даёт та же функция, по которой Session-ы грузят плагин.
- Почему здесь: review раунда 1 (PR #2633): Session-ы грузят копию плагина из сборки (`sessionHarnessPlugin` в
  `src/main/vendors/claude/options.ts`, ADR-0049), а список смотрел в `<Harness home>/plugin` и только при установленном
  плагине.
- Без него: без установленного Harness-а агенты получали бы `common.md` и `orchestrator.md`, а вкладка их не показывала;
  при установленном — показывала бы правила установленной копии, а не загруженной.
- Требование: [Что строить](../issues/06-context-instructions-и-claude-memory.md#что-строить)
- Риски и пробелы test-ов: `test/unit/project-instructions-app.test.ts` подменяет store, layout, Electron, копию сборки,
  найденный Harness и `bin/profile`; настоящий запуск `bin/profile` здесь не проверяется.

## 6. Окно Linked machine ничего не спрашивает

Code: `src/renderer/project-panel/ContextTab.tsx:88-96` · key lines: 89, 92, 93

```tsx
export function ContextTab({ projectId }: { projectId: string }): ReactElement {
  const elsewhere = windowMachine() !== null
  return (
    <div className="w-project-panel__context" data-testid="project-panel-context">
      <Block title="Instructions">{elsewhere ? <p className="w-project-panel__note">{INSTRUCTIONS_ELSEWHERE}</p> : <Instructions key={projectId} projectId={projectId} />}</Block>
      <Block title="Claude memory">{elsewhere ? <p className="w-project-panel__note">{CLAUDE_MEMORY_ELSEWHERE}</p> : <ClaudeMemoryPanel key={projectId} projectId={projectId} />}</Block>
    </div>
  )
}
```

- Что делает: два блока вкладки. На своей Machine — список Instructions и `ClaudeMemoryPanel` без правок; в окне Linked
  machine вместо каждого — причина, и ни один канал не вызывается. `key` у Instructions сбрасывает строки и причину
  прежнего Project-а сразу при смене Project-а.
- Почему здесь: Ticket называет `src/renderer/project-panel/` и «Claude memory — компонент из Settings как есть»;
  проверка `windowMachine()` — та же, что у `ClaudeMemorySection.tsx`, и текст причины теперь общий.
- Без него: окно Linked machine вызвало бы `local`-каналы своего main, а тот не знает этого Project-а — вместо причины
  была бы ошибка.
- Требование: [Что строить](../issues/06-context-instructions-и-claude-memory.md#что-строить)
- Риски и пробелы test-ов: окно Linked machine в test-е задано параметром адреса `?machine=`; настоящее соединение
  с другой Machine не поднимается.

## 7. Что сознательно не меняли

`ClaudeMemoryPanel` и чтение Claude memory в main не тронуты: вкладка ставит компонент как есть. `CLAUDE.local.md`,
`.claude/CLAUDE.md`, вложенные CLAUDE.md и skills в список не входят — spec называет пять видов файлов. Перевод feature
page в `docs/features/ru/` не правился (ADR-0088), полная страница — Ticket 12.

- Требование: [Где в коде](../issues/06-context-instructions-и-claude-memory.md#где-в-коде)

## 8. Как проверено

`node scripts/vitest-electron.mjs` по 17 файлам (новые `test/unit/project-instructions.test.ts`,
`test/unit/project-instructions-app.test.ts` и `test/unit/project-panel-context.test.tsx`,
`test/unit/project-panel.test.tsx`, все test-ы Claude memory, `test/unit/link-access.test.ts`,
`test/unit/session-view.test.tsx`, `test/unit/harness-locate.test.ts`, `test/contract/ipc.test.ts`,
`test/contract/ipc-renderer.test.tsx`) — exit 0, 459 test-ов. Новые test-ы были красными до кода. `pnpm typecheck` и
`pnpm lint` — exit 0. Мутанты раунда 1 (папка как файл, Open без `.md`, правила у старого Harness-а, проглоченный отказ
`openPath`, данные в окне Linked machine, Open по пути) и раунда 2 (правила из `<Harness home>/plugin`,
`profileDir: null`, `claudeHome()` вместо `claudeConfigDir()`, обращённая проверка `pluginDir`, без `key`, ошибка списка
как пустой список) — каждый красный.

- Требование: [Готово, когда](../issues/06-context-instructions-и-claude-memory.md#готово-когда)

## Проверить себя

1. AGENTS.md репозитория — ссылка на программу `Tool.app`. Что увидит владелец в списке и что будет по Open?
   - Ответ: строку AGENTS.md с размером файла программы; Open откажет с причиной «not a Markdown file», ничего не запустив
   - Строки: `src/main/projects/instructions.ts:93-94`
2. Почему окно Linked machine не может просто вызвать `projectInstructions.list`?
   - Ответ: канал `local` — вызов ушёл бы в main своей машины, который этого Project-а не знает; поэтому окно показывает причину и ничего не шлёт
   - Строки: `src/renderer/project-panel/ContextTab.tsx:89-93`
3. На машине нет установленного Harness-а. Будут ли во вкладке строки правил Harness-а и откуда?
   - Ответ: будут: Session-ы и тогда грузят копию плагина из сборки, и список берёт папку у той же функции; нет их только у старого Harness-а
   - Строки: `src/main/ipc/project-instructions.ts:48-50`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Narrow check of a rebase (not a review round), head 26b1b6f9d. The rebase onto main after #2631 (ticket 05) had conflicts in src/renderer/project-panel/ProjectPanel.tsx and docs/features/sessions.md. They are resolved so that ticket 05's `WorkTab rail={rail}` stays and the Context tab goes between Work and Session; the header comment now says three tabs. The round 2 VERIFIED verdict stands for the rest of the diff.
>
> Implementer's checks on the rebased head: 19 test files, 498 tests, exit 0; typecheck exit 0; lint exit 0; story-check exit 0.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: not measured

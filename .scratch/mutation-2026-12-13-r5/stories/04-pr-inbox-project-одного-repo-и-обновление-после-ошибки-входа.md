# Code story — mutation-2026-12-13-r5 04: PR inbox: Project одного repo и обновление после ошибки входа

Kind: pr · Epic: mutation-2026-12-13-r5 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Один PR inbox app собирается в `sharedPrInbox` (`src/main/ipc/pr-inbox.ts:109`). Два места в нём не проверял ни один
test: выбор папок репозиториев `repoFolders` (`:68`–`:71`; Project из одного repo, `repos: []`, читает свой корень) и
подписка на Health check (`:126`–`:130`; `prInbox.changed` только для Project-ов с ошибкой входа). `repoFolders` не
экспортирован, а test-ы файла собирают `PrInbox` со своим `repos`. Поэтому mutant-ы M3 (`> 0` → `>= 0`, `:70`) и M4
(`=== true` → `!== true`, `:128`) оставались зелёными. Код при этом верен: PR добавляет только test-ы.

- Требование: [Что происходит](../issues/04-pr-inbox-project-одного-repo-и-обновление-после-ошибки-входа.md#что-происходит)

## 2. Модуль грузится заново, с подменой store, layout-ов и broadcast

Code: `test/contract/pr-inbox.test.ts:1523-1546` · key lines: 1524, 1525, 1534, 1540, 1544

```ts
  async function appModule(projects: AppProject[]) {
    vi.resetModules()
    vi.doMock('../../src/main/projects/store', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/projects/store')>()),
      projectStore: () => ({
        list: () => projects.map(({ id, path }) => ({ id, path })),
        dataDir: (id: string) => projects.find((each) => each.id === id)!.dataDir,
        get: (id: string) => projects.find((each) => each.id === id)!,
      }),
    }))
    vi.doMock('../../src/main/workflow/folder', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/workflow/folder')>()),
      projectLayouts: () => ({
        get: async (root: string) => ({ root, repos: projects.find((each) => each.path === root)!.repos.map((path) => ({ name: path, path })) }),
      }),
    }))
    vi.doMock('../../src/main/broadcast', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/broadcast')>()),
      toEveryWindow: (send: (client: { send: (channel: string, payload: unknown) => void }) => void) => send({ send: (channel, payload) => void sent.push({ channel, payload }) }),
    }))
    const inbox = await import('../../src/main/ipc/pr-inbox')
    const health = await import('../../src/main/first-run/health-reports')
    return { sharedPrInbox: inbox.sharedPrInbox, healthReports: health.healthReports }
  }
```

- Что делает: перед каждым test-ом блока сбрасывает кэш модулей и подменяет три функции — список Project-ов, layout
  Project-а и рассылку окнам; остальные экспорты этих модулей — настоящие. `sharedPrInbox` и `healthReports` берутся
  из одного свежего набора модулей, так что подписка reader-а висит на том же `HealthReports`, что зовёт test.
- Почему здесь: Ticket называет этот путь первым — `vi.mock` с `importOriginal` для `projectStore`,
  `projectLayouts` и `toEveryWindow`, без изменения кода. `vi.doMock` вместо `vi.mock`: подмена не поднимается в
  начало файла и не трогает остальные 66 test-ов; `afterEach` снимает её (`vi.doUnmock`, `vi.resetModules`).
- Без него: `sharedPrInbox` — singleton модуля; без нового модуля на test второй test получил бы reader первого, а
  без подмены `projectStore` reader читал бы Project-ы из папки данных app.
- Требование: [Что делаем, «Как дотянуться до кода»](../issues/04-pr-inbox-project-одного-repo-и-обновление-после-ошибки-входа.md#что-делаем)
- Риски и пробелы test-ов: подменённый layout несёт только `root` и `repos`; остальные поля `ProjectLayout`
  `repoFolders` не читает.

## 3. Project одного repo читает свой корень, Project над несколькими — папки layout-а

Code: `test/contract/pr-inbox.test.ts:1549-1567` · key lines: 1550, 1555, 1559, 1565, 1566

```ts
  function reposOf(reader: PrInbox, root: string): Promise<readonly string[]> {
    return (reader as unknown as { options: PrInboxOptions }).options.repos(root)
  }

  it('a Project of one repository reads its root; a Project over several reads the repositories of its layout', async () => {
    const base = tempDir()
    const single: AppProject = { id: 'p1', path: gitFolder(join(base, 'single'), API), dataDir: tempDir(), repos: [] }
    const several: AppProject = {
      id: 'p2',
      // The root of a Project over several repositories is a repository too here: only the layout's are read.
      path: gitFolder(join(base, 'several'), OTHER),
      dataDir: tempDir(),
      repos: [gitFolder(join(base, 'several', 'api'), API), gitFolder(join(base, 'several', 'web'), WEB)],
    }
    const app = await appModule([single, several])
    const reader = app.sharedPrInbox()
    expect(await reposOf(reader, single.path)).toEqual([API])
    expect(await reposOf(reader, several.path)).toEqual([API, WEB])
  })
```

- Что делает: корень Project-а из одного repo — локальный git-репозиторий с origin `demo-org/api`; layout без
  репозиториев → reader читает `[demo-org/api]`. Корень Project-а над двумя repo сам с origin `demo-org/other`, но
  читаются только папки layout-а — `demo-org/api` и `demo-org/web`.
- Почему здесь: Ticket просит `repoFolders(root)` равно `[root]` при `repos: []` и пути repo при двух. `repoFolders`
  не экспортирован, и test зовёт `repos` из options reader-а — ту функцию, что вызывает каждое чтение
  (`src/main/ipc/pr-inbox.ts:116`); для этого приведение типа к закрытому полю `options`. `remoteRepos` настоящий:
  `git remote get-url` читает только локальный config.
- Без него: mutant M3 (`>= 0`) отдаёт Project-у из одного repo пустой список — inbox пуст без ошибки; mutant «всегда
  корень» (`> 99`) читает у Project-а над несколькими repo свой корень (`demo-org/other`).
- Требование: [Что делаем, пункт 1](../issues/04-pr-inbox-project-одного-repo-и-обновление-после-ошибки-входа.md#что-делаем)
- Риски и пробелы test-ов: test держится за имя закрытого поля `options` у `PrInbox`; переименование поля сломает
  test, а не код. Путь Send ответов (`sharedPrReplySender`, `:147`) зовёт тот же `repoFolders` и отдельно не
  проверен.

## 4. После проверки Health check обновляется только Project с ошибкой входа

Code: `test/contract/pr-inbox.test.ts:1569-1580` · key lines: 1575, 1578, 1579

```ts
  it("a change of Health check's report reaches only the Projects whose read failed at the sign-in", async () => {
    const failed: AppProject = { id: 'p1', path: tempDir(), dataDir: tempDir(), repos: [] }
    const fine: AppProject = { id: 'p2', path: tempDir(), dataDir: tempDir(), repos: [] }
    const app = await appModule([failed, fine])
    const reader = app.sharedPrInbox()
    const snapshot = reader.snapshot.bind(reader)
    vi.spyOn(reader, 'snapshot').mockImplementation((projectId) => ({ ...snapshot(projectId), signInFailed: projectId === failed.id }))
    expect(sent).toEqual([])

    app.healthReports().setChecks({ checks: [], checkedAt: new Date(START).toISOString() })
    expect(sent).toEqual([{ channel: `${IPC_CHANNEL_PREFIX}prInbox.changed`, payload: { projectId: 'p1' } }])
  })
```

- Что делает: у `p1` snapshot говорит `signInFailed: true`, у `p2` — `false`; новый отчёт Health check
  (`setChecks`) рассылает окнам ровно одно `prInbox.changed` — для `p1`.
- Почему здесь: Ticket называет этот test (пункт 2) и событие через `healthReports().setChecks(…)`. Ошибка входа
  подменена на экземпляре reader-а: настоящая потребовала бы чтения через gh и account из Profile-а, то есть запуска
  скрипта Harness.
- Без него: mutant M4 (`!== true`) обновлял бы `p2` вместо `p1` — окно показывало бы старую ошибку входа, хотя вход
  уже починен.
- Требование: [Что делаем, пункт 2](../issues/04-pr-inbox-project-одного-repo-и-обновление-после-ошибки-входа.md#что-делаем)
- Риски и пробелы test-ов: что `signInFailed` ставится после настоящего отказа GitHub, проверяют test-ы блока
  «Health check (worfy-auth-check ticket 07)» того же файла, а не этот.

## 5. Что сознательно не меняли

- `src/main/ipc/pr-inbox.ts`: `repoFolders` не экспортирован, тело подписки не вынесено — mock-и не ломают соседние
  test-ы, и запасной путь Ticket-а не понадобился.
- Существующие test-ы не тронуты. Feature pages: поведение не менялось, страницы не правились.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts` без mutant-ов — exit 0, 68 из 68.
- С каждым mutant-ом отдельно — exit 1, падает ровно свой test: M3 (`> 0` → `>= 0`, `:70`), «всегда корень»
  (`> 0` → `> 99`, `:70`), M4 (`=== true` → `!== true`, `:128`).
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему `sharedPrInbox` и `healthReports` импортируются после `vi.resetModules` в одном и том же `appModule`?
   - Ответ: подписка reader-а висит на `HealthReports` того набора модулей, из которого загружен `pr-inbox.ts`;
     `setChecks` на экземпляре из другого набора до неё не дошёл бы, и test молчал бы при любом mutant-е.
   - Строки: `test/contract/pr-inbox.test.ts:1524-1545`
2. Зачем корню Project-а над двумя repo свой origin `demo-org/other`?
   - Ответ: так корень сам — настоящий кандидат: код, который читает корень вместо папок layout-а, получил бы
     `[demo-org/other]`, а не пустой список, и test проверяет выбор папок, а не то, что корень не repo.
   - Строки: `test/contract/pr-inbox.test.ts:1557-1566`
3. Почему test ошибки входа ждёт ровно одно событие, а не «событие для `p1`»?
   - Ответ: M4 ломает обе стороны — убирает `p1` и добавляет `p2`; равенство всего списка ловит и лишнее
     обновление Project-а без ошибки.
   - Строки: `test/contract/pr-inbox.test.ts:1578-1579`

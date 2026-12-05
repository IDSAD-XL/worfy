# Code story — worfy-results 04: Файл Evidence из того же commit-а main, что и его строка

Kind: pr · Epic: worfy-results · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Строки Evidence worfy читает из commit-а main-ветки (ADR-0107), а сами файлы — с диска, из корня Ticket-ов. Когда
папка Project-а отстаёт от main, строка уже есть, а файла в папке ещё нет: вместо миниатюры — «File not found».

- Требование: [Что происходит](../issues/04-файл-evidence-из-commit-а-main.md#что-происходит)

## 2. Адрес файла несёт commit, из которого прочитана строка

Code: `src/shared/workflow/evidence.ts:261-273` · key lines: 262, 272

```ts
export function evidenceCommitOf(source: WorkflowSourceView | null | undefined): string | null {
  return source?.ref != null && source.sha !== null && COMMIT_SHA.test(source.sha) ? source.sha : null
}

/**
 * The address of an Evidence file (evidenceFileUrl of src/shared/images.ts) from the commit its line was read from
 * (ADR-0120, point 5): `?commit=<sha>`, and main reads the bytes from git objects of that commit; without a commit
 * (null) main reads the Tickets root on the disk, as before. Null for a Project id without a project label.
 */
export function evidenceFileAt(projectId: string, relPath: string, commit: string | null): string | null {
  const url = evidenceFileUrl(projectId, relPath, null)
  return url === null || commit === null ? url : `${url}?${EVIDENCE_COMMIT_PARAM}=${commit}`
}
```

- Что делает: `evidenceCommitOf` берёт commit модели workflow, только если модель прочитана из main-ветки (у источника
  есть `ref`); модель из папки даёт null. `evidenceFileAt` добавляет к прежнему адресу `?commit=<sha>`, без commit-а
  адрес прежний.
- Почему здесь: Ticket называет `src/shared/workflow/evidence.ts` среди своих файлов; функция нужна и окну, и (потом)
  Results. Почему commit — параметр запроса, а не часть имени, записано в «Итог»: имя store и имя файла не меняются.
- Без него: окно не может сказать main, из какого commit-а строка, и main читает только диск.
- Требование: [Что строить](../issues/04-файл-evidence-из-commit-а-main.md#что-строить), пункт 1
- Риски и пробелы test-ов: модель из папки, у которой есть `sha` HEAD (main-ветка не разрешилась), commit-а не даёт —
  это проверяет contract test; `TicketEvidence` в focus mode передаёт commit той же строкой, что Acceptance, но
  отдельного test-а на него нет.

## 3. Протокол: адрес с commit-ом — файл этого commit-а

Code: `src/main/images/protocol.ts:412-423` · key lines: 414, 415, 418, 422

```ts
    if (store === null) return notFound()
    // An address that names a commit: the file of that commit, where the store reads one (ImageStore.committed).
    if (address.commit !== null && store.committed !== undefined) {
      if (servedParts(store, address.name, options.paths ?? nativePath) === null) return notFound()
      let file: CommittedFile | null
      try {
        file = await store.committed(address.commit, address.name)
      } catch {
        return notFound()
      }
      if (file !== null) return committedResponse(request.method, nativePath.extname(address.name).toLowerCase(), store, file, request.headers?.get('range'))
    }
```

- Что делает: имя сначала проходит те же правила store, что и для диска (шаблон, части без `..`, расширение); потом
  store отдаёт файл commit-а. Ответ null от store значит «этот Project читается из папки», и дальше идёт прежний путь
  с диска.
- Почему здесь: Ticket называет `src/main/images/protocol.ts`; `parseImageUrl` там же принимает только полный SHA в
  `commit`, иначе адрес — 404.
- Без него: commit в адресе ничего бы не менял — снова «File not found» у отставшей папки.
- Требование: [Что строить](../issues/04-файл-evidence-из-commit-а-main.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: store картинок сообщений и Canvas не имеет `committed` и отдаёт файл, как раньше, —
  проверено в `test/contract/image-protocol.test.ts`.

## 4. Байты commit-а — из git objects, только для Project-а, читаемого из main

Code: `src/main/images/stores.ts:124-131` · key lines: 126, 127, 130

```ts
  const committed = async (commit: string, name: string): Promise<CommittedFile | null> => {
    // Where the workflow is read from: only a main branch read from git objects has its Evidence there too.
    const source = await resolveSource(root, layout, { details: false, ...(projects.git === undefined ? {} : { git: projects.git }) })
    if (source.kind !== 'ref') return null
    // shortcut: each request reads the whole file again, a clip's every range too (two git processes, up to 8 MB); redo
    // with a cache by blob when seeking a clip of the main branch is slow.
    return committedFile(source.top, commit, `${source.ticketsRel}/${name}`, EVIDENCE_FILE_LIMIT_BYTES, projects.git, projects.blob)
  }
```

- Что делает: спрашивает, откуда читается workflow Project-а (`resolveSource`, ADR-0107). Silent mode, корень Ticket-ов
  вне git, main-ветка, которая не разрешается, — null, файл с диска. Иначе — файл `<корень Ticket-ов>/<имя>` в commit-е
  адреса: `git ls-tree` одного пути и `git cat-file blob`, два отдельных процесса.
- Почему здесь: Ticket называет `src/main/images/stores.ts`; правило «где worfy и сейчас читает папку — с диска» —
  пункт 2 «Что строить» и пункт 5 ADR-0120.
- Без него: Silent mode получил бы файл из git, которого там нет (Workflow folder не в ветке), а файл commit-а не
  нашёлся бы в репозитории.
- Требование: [Что строить](../issues/04-файл-evidence-из-commit-а-main.md#что-строить), пункт 2
- Риски и пробелы test-ов: каждый запрос читает файл заново (`shortcut:` в коде) — при частой перемотке длинного клипа
  это до 8 MB на запрос; скорость не измерялась.

## 5. Из commit-а — только файл, без ссылок и не больше 8 MB

Code: `src/main/images/stores.ts:92-105` · key lines: 94, 96, 98, 100

```ts
  for (const record of listed.split('\0')) {
    const tab = record.indexOf('\t')
    if (tab === -1 || record.slice(tab + 1) !== path) continue
    const [mode, type, oid, size] = record.slice(0, tab).trim().split(/\s+/u)
    if (type !== 'blob' || mode === '120000' || oid === undefined) return 'missing'
    if (!Number.isFinite(Number(size))) return 'missing'
    if (Number(size) > limit) return 'too-large'
    try {
      return { bytes: await blob(top, oid, limit) }
    } catch {
      return 'missing'
    }
  }
  return 'missing'
```

- Что делает: из ответа `git ls-tree -l` берёт ровно запрошенный путь; ссылка (mode 120000) и не-файл — 404, больше
  8 MB — 413 без чтения байтов, иначе байты blob-а.
- Почему здесь: правило «no symlink on any step» store Evidence (`src/main/images/protocol.ts`) действует и для файла
  из commit-а: ADR-0120, пункт 5 — «какие файлы отдаёт store Evidence, не меняется».
- Без него: ссылка в commit-е отдала бы свой текст как картинку, а файл больше 8 MB читался бы целиком.
- Требование: [Что строить](../issues/04-файл-evidence-из-commit-а-main.md#что-строить), пункт 1
- Риски и пробелы test-ов: ссылка, файл больше 8 MB, несуществующий commit и путь вне `evidence/` — в contract test-е.

## 6. Без lazy fetch: в partial clone git не ходит в origin

Code: `src/main/images/stores.ts:59-59` · key lines: 59

```ts
export const evidenceGitEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> => ({ ...gitEnv(env), GIT_NO_LAZY_FETCH: '1' })
```

- Что делает: оба процесса git, `ls-tree` (`evidenceGit`) и `cat-file blob` (`readBlob`), получают окружение `gitEnv`
  и `GIT_NO_LAZY_FETCH=1`. В partial clone, где blob-а нового скриншота нет, файл не находится (404), а не скачивается.
- Почему здесь: находка ревью PR #2669, круг 1: без него git в partial clone (`--filter=blob:none`), чья папка отстаёт
  от main, скачал бы blob из `origin` (до 60 с) и записал бы его в `.git/objects` — против ADR-0005 и пункта 4
  «Готово, когда».
- Без него: worfy писал бы в репозиторий Project-а и ходил бы в сеть при показе миниатюры.
- Требование: [Готово, когда](../issues/04-файл-evidence-из-commit-а-main.md#готово-когда), пункт 4
- Риски и пробелы test-ов: contract test делает настоящий partial clone через `file://`; git старше 2.44 переменную не
  знает, и на нём lazy fetch остался бы.

## 7. Перемотка клипа из commit-а

Code: `src/main/images/protocol.ts:357-367` · key lines: 358, 363, 364

```ts
function committedResponse(method: string, extension: string, store: ImageStore, file: CommittedFile, header: string | null | undefined): Promise<Response> | Response {
  if (file === 'too-large') return store.media ? tooLargeMedia(store.limit) : notFound()
  if (file === 'missing') return notFound()
  const { bytes } = file
  if (bytes.byteLength > store.limit) return store.media ? tooLargeMedia(store.limit) : notFound()
  if (!store.media) return imageResponse(method, extension, bytes)
  return rangedResponse(method, extension, bytes.byteLength, header, async (body, start) => {
    body.set(bytes.subarray(start, start + body.length))
    return true
  })
}
```

- Что делает: файл commit-а отвечает через ту же `rangedResponse`, что и файл с диска: `Range` — 206 с
  `Content-Range`, за концом — 416, HEAD без байтов.
- Почему здесь: «Перемотка клипа остаётся» — пункт 3 «Что строить»; общая часть ответа вынесена из `mediaResponse`,
  чтобы оба источника отвечали одинаково.
- Без него: `<video>` с адресом из commit-а не смог бы перематывать.
- Требование: [Что строить](../issues/04-файл-evidence-из-commit-а-main.md#что-строить), пункт 3
- Риски и пробелы test-ов: перемотка в настоящем окне (Chromium) не проверялась — только ответы handler-а.

## 8. Матрица Evidence и Acceptance передают commit модели

Code: `src/renderer/acceptance/AcceptanceView.tsx:277-277` · key lines: 277

```tsx
      <EvidenceMatrix projectId={ticket.projectId} epic={ticket.epic} items={[{ ...item, text: plainText(item) }]} repoUrl={repoUrl} baseDir={baseDir} commit={evidenceCommitOf(model?.source)} />
```

- Что делает: Acceptance берёт commit из модели workflow своего Project-а и отдаёт матрице; `EvidencePreview` строит
  адрес скриншота, клипа и contact sheet через `evidenceFileAt`. Focus mode (`TicketEvidence`) делает то же.
- Почему здесь: Ticket называет `AcceptanceView.tsx`, `EvidenceMatrix.tsx` и `EvidencePreview.tsx`; «работает в матрице
  Evidence и в Acceptance» — пункт 4 «Что строить».
- Без него: окно строило бы адрес без commit-а, и main читал бы диск.
- Требование: [Что строить](../issues/04-файл-evidence-из-commit-а-main.md#что-строить), пункт 4
- Риски и пробелы test-ов: строка пункта приходит из очереди Acceptance, а commit — из модели workflow; если main
  сдвинулся между ними, адрес назовёт новый commit — файл в нём тот же, пока его не удалили. Focus mode
  (`TicketEvidence`) и Acceptance — каждый со своим unit test-ом.

## 9. Что сознательно не меняли

- `.github/workflows/ci.yml` не менялся: новый contract test идёт в общем наборе shard-ов.
- `src/main/workflow/reader.ts` и `src/main/ipc/images.ts` не менялись: commit уже есть в модели (`source.sha`), а
  `images.status` идёт через тот же handler.
- Окно Linked machine по-прежнему не показывает Evidence: store Evidence не отдаётся по связи.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/evidence-from-commit.test.ts` — 9 test-ов, exit 0; первые 7 до кода
  были красными, test partial clone до `GIT_NO_LAZY_FETCH` был красным (200 вместо 404). Настоящий git-репозиторий,
  папка на commit-е до `origin/main`.
- Test-ы затронутых модулей (протокол картинок, store Evidence, Canvas и Linked machine картинки, projects, matrix,
  Acceptance, правила Evidence, results-list) — 12 файлов, 373 test-а, exit 0. `pnpm lint`, `pnpm typecheck` — exit 0.
  Gate fast не запускался по брифу.
- Mutant-ы (9), все красные: проверка «main-ветка» обращена; Range клипа из commit-а читает с начала; ссылка в commit-е
  не отклоняется; Acceptance не передаёт commit; focus mode (`TicketEvidence`) не передаёт commit; `evidenceCommitOf`
  берёт sha модели из папки; contact sheet без commit-а; `readBlob` и `evidenceGit` без `GIT_NO_LAZY_FETCH` (каждый
  отдельно). Для `COMMIT_SHA` test с 41 hex был красным до правки regex-а.

## Проверить себя

1. Project в Silent mode, адрес файла Evidence несёт commit. Откуда придут байты и почему?
   - Ответ: с диска: `resolveSource` для Silent mode не даёт main-ветку, `committed` отвечает null, и handler идёт
     прежним путём.
   - Строки: `src/main/images/stores.ts:127`, `src/main/images/protocol.ts:422`
2. В commit-е по пути скриншота лежит символическая ссылка на другой файл. Что получит окно?
   - Ответ: 404 — запись `ls-tree` с mode 120000 отклоняется до чтения байтов.
   - Строки: `src/main/images/stores.ts:96`
3. Модель прочитана из папки, потому что main-ветка не разрешилась, и у источника есть sha HEAD. Будет ли commit в адресе?
   - Ответ: нет — commit берётся только у источника с `ref`, а у такого источника `ref` null.
   - Строки: `src/shared/workflow/evidence.ts:262`

## 11. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of PR #2669 (worfy-results 04), head 4f2a69c9f, the same two lenses on the delta 01e580e9c..4f2a69c9f.
> - Correctness: the med finding is closed: test/unit/evidence-matrix.test.tsx:275 renders TicketEvidence and goes red when `commit=` is removed at EvidenceMatrix.tsx:227. The partial-clone contract test catches a real lazy fetch (without GIT_NO_LAZY_FETCH the blob is fetched and the answer is 200 instead of 404); it builds the clone URL with pathToFileURL and sets uploadpack.allowFilter on the origin, so it holds on all three runners. The stricter COMMIT_SHA breaks nothing (main-ref.ts uses its own pattern).
> - Security: both lows of round 1 are closed: COMMIT_SHA is exactly 40 or 64 hex for every reader (parseImageUrl, committedFile at stores.ts:84); ls-tree and cat-file run with evidenceGitEnv (GIT_NO_LAZY_FETCH=1, stores.ts:59-75, :83); a renamed variable turns 2 of 9 contract tests red. ls-tree now has a 1 MB output cap and a 60 s timeout; still execFile without a shell.
> - Low, not blocking: git older than 2.44 ignores GIT_NO_LAZY_FETCH (e.g. Xcode Command Line Tools 15, git 2.39), so in a partial clone behind main it may still write fetched objects into .git/objects; the reading of ticket files from main (reader.ts) already behaves the same. The preview key at EvidenceMatrix.tsx:176 and the short «File not found» while the Acceptance model loads (AcceptanceView.tsx:277) stay without a test.
> - Ran: 6 test files 167/167 exit 0; the two protocol contract tests 54/54 exit 0; typecheck exit 0; eslint on the changed files exit 0; mutants: TicketEvidence without commit red, env without GIT_NO_LAZY_FETCH red.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: not measured

Code: `test/unit/evidence-matrix.test.tsx:275-275` · key lines: 275

```tsx
  it('the matrix of a focused Ticket shows the files of the main branch commit its workflow model was read from (worfy-results ticket 04)', async () => {
```

# Code story — worfy-results 13: Results с картинками в окне Linked machine

Kind: pr · Epic: worfy-results · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Окно Linked machine получало список Results без картинок: handler `results.get` для вызова через Link заменял каждую
картинку на `noImage('other-machine')` (`withoutImages`), и плитка писала «Preview on the other Machine». Картинки
Card-ов, Evidence и прототипы отдавались только своему окну. Владелец 2026-12-06 отменил это решение (ADR-0120,
Amendment 2026-12-06): с Linked machine видны картинки и прототип.

- Требование: [Что происходит](../issues/13-results-с-linked-machine.md#что-происходит)

## 2. `results.file`: файл называет Result, а не путь

Code: `src/main/results/result-files.ts:60-88` · key lines: 62, 64, 68, 76, 84

```ts
export async function readResultFileChunk(deps: ResultFilesDeps, request: ResultFileRequest): Promise<CardFileAnswer> {
  const { projectId, resultId, part, offset, length } = request
  if (!deps.hasProject(projectId)) throw new Error(`results.file: ${projectId} is not a Project of this Machine`)
  const result = await deps.result(projectId, resultId)
  if (result === null) return MISSING
  const { image } = result
  if (part === 'prototype') {
    const prototype = prototypeOf(result)
    if (prototype === null) return MISSING
    const topicDir = await deps.prototypeTopic(projectId, prototype.topic)
    // resolvePrototypeFile refuses a file over PROTOTYPE_FILE_LIMIT_BYTES itself: it is `missing` here.
    const file = topicDir === null ? null : await resolvePrototypeFile(topicDir, prototype.file, deps.prototypeFiles)
    return readFileChunk(file, offset, length, PROTOTYPE_FILE_LIMIT_BYTES)
  }
  if (image.status === 'picture') {
    const name = image[part]
    return name === null ? MISSING : readImageFileChunk(await deps.cardPictures(projectId), name, offset, length)
  }
  if (image.status !== 'evidence') return MISSING
  const name = part === 'light' ? image.path : image.darkPath
  if (name === null) return MISSING
  const store = await deps.evidence(projectId)
  if (store === null || !store.names.test(name)) return MISSING
  if (image.commit !== null && store.committed !== undefined) {
    const committed = await store.committed(image.commit, name)
    if (committed !== null) return committedChunk(committed, name, offset, length, Math.min(store.limit, RESULT_FILE_LIMIT_BYTES))
  }
  return readImageFileChunk(store, name, offset, length)
}
```

- Что делает: на Machine Project-а находит Result по id в своём списке (`ResultsHub.find`) и читает только файл, который
  этот Result сам называет: картинку темы `part` из store картинок Card-ов, Evidence из commit-а его строки (файл на
  диске — только когда commit-а нет), `.html` прототипа через `resolvePrototypeFile`. Чужой Project — ошибка; id не из
  списка и `part`, которого нет у Result-а, — `missing`; больше предела — `too-large`.
- Почему здесь: Ticket, «Что строить», пункт 1, — вход без пути, поиск Result-а по id в hub-е; новый канал выбран
  вместо расширения `images.file`, довод — в «Итог» Ticket-а.
- Без него: окну Linked machine нечем получить картинку Card-а, Evidence из commit-а и `.html` прототипа; путь во входе
  открыл бы чтение любого файла папки.
- Требование: [Что строить](../issues/13-results-с-linked-machine.md#что-строить), пункт 1
- Риски и пробелы test-ов: `test/contract/results-file.test.ts` строит hub над готовым списком; что настоящий список
  даёт те же id, проверяет `results-list.test.ts`.

## 3. Протокол окна A: адрес `results.<machine label>` идёт к Machine Project-а

Code: `src/main/images/protocol.ts:683-698` · key lines: 688, 690, 698

```ts
async function linkedResultResponse(request: ImageRequest, resultId: string, machineLabel: string, source: LinkedImageSource | undefined): Promise<Response> {
  const query = new URL(request.url).searchParams
  const projectIds = query.getAll(RESULT_PROJECT_PARAM)
  const parts = query.getAll(RESULT_PART_PARAM)
  const part = parts[0] as PictureTheme
  if (source === undefined || projectIds.length !== 1 || projectIds[0] === '' || parts.length !== 1 || !PICTURE_THEMES.includes(part)) return notFound()
  const result = { projectId: projectIds[0]!, resultId, part }
  const file = await source({ machineLabel, store: RESULT_FILES_STORE, name: resultId, head: request.method === 'HEAD', result })
  switch (file.status) {
    case 'unknown-machine':
    case 'missing':
      return notFound()
    case 'too-large':
      return tooLargeMedia(RESULT_FILE_LIMIT_BYTES)
    case 'unreachable':
      return plain(502, file.reason)
```

- Что делает: `worfy-image://results.<machine label>/<resultId>?project=…&part=…&key=…` в окне Linked machine
  превращается в запрос `results.file` к той Machine (`src/main/images/remote.ts`); через протокол окна идут только
  `light` и `dark` — `prototype` отдаётся только просмотрщику. Machine, чей worfy не знает канал, — 502, и окно рисует
  свой placeholder.
- Почему здесь: файл не в списке Ticket-а; Ticket, «Что строить», пункт 2, допускает адрес к `results.file` «или к
  `images.file` с machine label, как `src/main/images/remote.ts`» — тот же протокол и тот же второй источник.
- Без него: адрес `results.…` был бы 404, плитка — без картинки.
- Требование: [Что строить](../issues/13-results-с-linked-machine.md#что-строить), пункт 2
- Риски и пробелы test-ов: копий `?width=` для файлов Linked machine нет (shortcut), плитка декодирует скриншот целиком;
  скорость прокрутки не проверялась.

## 4. Прототип Linked machine: копия в кэше папки данных

Code: `src/main/results/prototype-viewer.ts:160-172` · key lines: 166, 170

```ts
    let topicDir: string | null
    if (machine === undefined) {
      topicDir = await this.deps.topicFolder(projectId, topic)
    } else {
      const linked = this.deps.linked
      if (linked === undefined) throw new Error('a prototype of a Linked machine is not shown here')
      topicDir = await keepLinkedPrototype(linked.cacheDir(), token, file, await linked.fetch(machine, { projectId, topic, file }))
    }
    const cached = machine !== undefined
    const refuse = async (reason: string): Promise<never> => {
      if (cached) await dropLinkedPrototype(this.deps.linked!.cacheDir(), token)
      throw new Error(reason)
    }
```

- Что делает: для прототипа Linked machine просмотрщик берёт `.html` по `results.file` в
  `<папка данных>/linked-prototypes/<token>/<file>` и дальше отдаёт его тем же обработчиком, CSP и стенами, что свой
  прототип; адрес страницы называет Machine (`prototypes-<project label>.<machine label>`). Отказ после записи копии
  удаляет её.
- Почему здесь: Ticket, «Что строить», пункт 4 — «открывается в просмотрщике Ticket-а 12… на диск Linked machine
  пишется не больше кэша в её папке данных».
- Без него: прототип Linked machine открывался бы только toast-ом «File is on <Machine>».
- Требование: [Что строить](../issues/13-results-с-linked-machine.md#что-строить), пункт 4
- Риски и пробелы test-ов: прототип, который грузит соседние файлы темы (картинки, `.js`), в копии их не находит —
  копируется только `.html`; в test-ах прототип одним файлом.

## 5. Копия уходит вместе с просмотрщиком

Code: `src/main/results/prototype-viewer.ts:194-198` · key lines: 197

```ts
  /** The viewer is closed: its page is served no more, and the copy of a Linked machine's prototype goes. */
  private forget(viewer: OpenViewer): void {
    this.open.delete(viewer.token)
    if (viewer.cached && this.deps.linked !== undefined) void dropLinkedPrototype(this.deps.linked.cacheDir(), viewer.token)
  }
```

- Что делает: закрытие просмотрщика и уничтожение его окна удаляют копию; при старте worfy весь каталог очищается
  (`clearLinkedPrototypes` в `src/main/index.ts`), так что копия не переживает и падения.
- Почему здесь: Ticket, «Что строить», пункт 4 — «кэш чистится при закрытии просмотрщика и при старте worfy».
- Без него: копии прототипов копились бы в папке данных A.
- Требование: [Готово, когда](../issues/13-results-с-linked-machine.md#готово-когда), пункт 3
- Риски и пробелы test-ов: удаление не ждёт ответа и пишет ошибку в log; удаление на Windows локально не проверялось.

## 6. Плитка: картинка с той Machine, снимков здесь нет

Code: `src/renderer/project-panel/ResultPicture.tsx:81-98` · key lines: 85, 91, 98

```tsx
  const [label] = useState(linkedMachineLabel)
  const { image } = result
  // A Linked machine whose worfy sends no pictures (older than worfy-results ticket 13), one whose file did not come, and
  // one without a machine label.
  if ((image.status === 'none' && image.reason === 'other-machine') || label === undefined || (label !== null && broken)) return <Elsewhere />
  if (image.status === 'picture') {
    const name = theme === 'dark' ? image.dark : image.light
    // The whole picture, no `?width=` copy: it is taken at the size of the Node, and its name holds the version of the
    // Card (its stamp), so it needs no `?v=`; the answer is no-store, so a picture taken again at that name is read anew.
    // In a Linked machine's window the name is the version of the address (resultFileUrl).
    const src = name === null || broken ? null : label === null ? cardPictureUrl(projectId, name) : resultFileUrl(projectId, result.id, theme, label, name)
    // The picture kept may be of older data of the same files (main shows it until the new one is taken).
    const current = name !== null && CARD_PICTURE_FILE_PATTERN.exec(name)?.[2] === image.stamp
    // No picture of this version in this theme yet: the page it is taken from, over the drawn tile or the older picture.
    // Only on the Machine of the Project: a Linked machine's window shows the pictures taken there.
    const prototype = prototypeOf(result)
    const subject = result.open.kind === 'card' ? { cardId: result.open.cardId } : prototype === null ? null : { prototype }
    const snapshot = label !== null || image.gaveUp || current || subject === null ? null : <CardSnapshot projectId={projectId} subject={subject} stamp={image.stamp} theme={theme} />
```

- Что делает: в окне Linked machine адрес картинки — `resultFileUrl`; снимок (`CardSnapshot`) не рисуется никогда.
  Старый worfy на той стороне (`other-machine`), файл, который не пришёл, и Machine без machine label дают
  «Preview on the other Machine».
- Почему здесь: Ticket называет `ResultPicture.tsx` среди файлов; правило «плитка остаётся только для worfy, который
  `results.file` ещё не знает» — «Что строить», пункт 2.
- Без него: окно A пыталось бы снимать Card B своим `<webview>` и просило бы локальные адреса, которых у A нет.
- Требование: [Готово, когда](../issues/13-results-с-linked-machine.md#готово-когда), пункт 4
- Риски и пробелы test-ов: старый A с новым B строит локальные адреса, получает 404 и рисует плитку без картинки —
  принятая деградация, не test-ирована.

## 7. Что сознательно не меняли

- Pin через Link — отказ при любом доступе, как было (Ticket 09).
- Причина `other-machine` осталась в схеме Result-а: её присылает старый B.
- `docs/features/ru/` не правился (ADR-0088).
- ADR-0120 не правился: Amendment 2026-12-06 уже описывает решение.

## 8. Как проверено

- `node scripts/vitest-electron.mjs` на test-ах затронутых модулей (33 файла) — exit 0; повтор на head:
  `results-file`, `link-access`, `card-snapshot`, `project-panel-results`, `results-list`, `ci-scope-e2e` — exit 0
  (177 test-ов).
- `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast не запускался по брифу (зависает на этом Mac).
- Mutant-ы (5), все красные: `result-files.ts` не читает commit; снимок в окне Linked machine не закрыт machine
  label-ом; `forget` не удаляет кэш; протокол пускает `part` `prototype`; `page()` просмотрщика не сравнивает machine
  label.
- `test/e2e/results-linked.spec.ts` локально не запускался — только в CI.

## Проверить себя

1. Окно A просит у B `results.file` с id Result-а, которого в списке B нет, но файл с таким именем лежит в папке. Что
   ответит B?
   - Ответ: `missing` — B ищет Result в своём списке и читает только файл, который тот называет; пути во входе нет.
   - Строки: `src/main/results/result-files.ts:63-64`
2. Почему скриншот из commit-а приходит в окно A тем же, что видит окно B, даже когда файл на диске B уже другой?
   - Ответ: при `image.commit` B читает файл из этого commit-а (`store.committed`), а не с диска.
   - Строки: `src/main/results/result-files.ts:83-85`
3. Что останется на диске A, если worfy упадёт с открытым просмотрщиком прототипа B?
   - Ответ: копия в `linked-prototypes` до следующего старта; при старте каталог очищается целиком.
   - Строки: `src/main/index.ts:276-278`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> worfy-results/13 — Results with pictures and prototypes in the Linked machine window. Head e2b69401e, round 1. Two reviewers, lenses correctness and security; both VERIFIED.
>
> - results.file (project / read): no path on input; the Result is found by id in this Machine's own list of the Project; a foreign Project is refused, an unknown id or a missing part answers missing; chunks of at most 4 MB stop at the file size; Evidence is read from the commit of its line; a prototype over 8 MB answers missing (written in «Итог»). Link access off → refused; Read only passes read calls only; errors carry no paths.
> - images.file still gives the other Machine only the shared stores; the new results address without a machine label answers 404; html/svg are not served as pictures (nosniff, default-src 'none').
> - The Linked prototype cache: <data root>/linked-prototypes/<random token>/<file>, the name checked before the write (wx flag); removed on viewer close, window destroy and at start; the viewer and the page handler tell pages apart by the machine label. No new write channel; results.prototype.open is local.
> - Tests by name: 260 (correctness) and 107 (security) tests exit 0; pnpm typecheck exit 0. Mutants red: hasProject check (result-files.ts:62), forget on window destroy (prototype-viewer.ts:180), machine label compare (prototype-pages.ts:152).
>
> Noted (low, do not block):
> - result-files.ts:82 — the store-name check of an Evidence path has no test (a mutant removing it survived); the path is already normalised by evidenceFileOf, so it is a duplicate guard.
> - linked-prototypes.ts:66 — a failed write (full disk) leaves a half file in its token folder until the next start; the viewer never serves it.
>
> Not verified locally: the e2e test/e2e/results-linked.spec.ts (CI only); a real older worfy on the other side. The merge waits for ci-ok on this head. The manual item (mac stable + windows stable) waits for the owner.
>
> Review depth: medium — ticket 13 header
> Review tokens: 240849

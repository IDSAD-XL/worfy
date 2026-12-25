# Code story — worfy-polish 415: Evidence: «Open in default app» говорит, почему не открыл, а новый commit не закрывает скриншот

Kind: pr · Epic: worfy-polish · Ticket: 415 · PR: - · Language: ru

## 1. Что было не так

Матрица Evidence показывает файл из commit-а main, а «Open in default app» открывает файл с диска. Когда папка Project-а отстала, файла там нет, и отказ уходил только в консоль;
старая версия открывалась молча. Каждый новый commit в main создавал превью заново: открытый скриншот закрывался, клип начинался сначала. Картинка Card, чья плитка ушла с экрана
во время записи файла, сохранялась, но список о ней не узнавал.

- Требование: [Что происходит](../issues/415-evidence-открыть-файл-которого-нет-на-диске.md#что-происходит)

## 2. Человек узнаёт, почему файл не открылся

Code: `src/renderer/canvas/nodes/EvidenceMatrix.tsx:103-121` · key lines: 106, 111, 118

```ts
async function openEvidenceFile(projectId: string, path: string, commit: string | null, shown: string | null): Promise<void> {
  const name = path.split(/[\\/]/).at(-1) ?? path
  dismissToast(OPEN_TOAST)
  const result = await invoke('shell.openInEditor', { projectId, path })
  if (!result.ok) {
    const reason = failureReason('shell.openInEditor', result.error)
    // A Project removed from worfy meanwhile: main's reason holds its id, which says nothing to a person.
    if (reason.includes(`id ${projectId}`)) tellOpen(`${name} could not be opened: the Project is no longer in worfy`)
    else if (!reason.endsWith(FILE_MISSING)) tellOpen(`${name} could not be opened: ${reason}`)
    else if (commit === null) tellOpen(`${name} is not in the Project folder.`)
    else tellOpen(`${name} is not in the Project folder, which seems to lag behind the main branch. Pull the main branch there, then open the file again.`)
    return
  }
  if (result.value.revealedIn !== undefined) showRevealed(result.value.revealedIn)
  if (commit === null || shown === null || result.value.outcome === 'cancelled') return
  const differs = await invoke('images.differsOnDisk', { url: shown })
  if (!differs.ok) console.error('images.differsOnDisk failed:', differs.error)
  else if (differs.value) tellOpen(`${name} in the Project folder differs from the one shown here, which comes from the main branch. If the folder lags behind, pull the main branch there.`)
}
```

- Что делает: открывает файл с диска и показывает toast в двух случаях: main отказал или на диске не тот файл, что показан. Причина идёт без имени канала и без id Project-а. Отказ «does not exist» переводит в совет сделать pull, если матрица читает main.
- Почему здесь: ticket называет `openFile` этого файла. Через неё идут и overlay, и ссылка строки.
- Без него: overlay закрывался, и больше ничего не происходило.
- Требование: [Что делаем](../issues/415-evidence-открыть-файл-которого-нет-на-диске.md#что-делаем)
- Риски и пробелы test-ов: toast стоит до закрытия, потому что поверх окна уже открыта другая программа. Настоящий `shell.openPath` в test-ах не вызывается.

## 3. main сравнивает два файла

Code: `src/main/images/protocol.ts:900-907` · key lines: 903, 905, 906

```ts
export async function differsOnDisk(handler: (request: ImageRequest) => Promise<Response>, url: string): Promise<boolean> {
  const disk = new URL(url)
  disk.searchParams.delete(EVIDENCE_COMMIT_PARAM)
  const [shown, there] = await Promise.all([url, disk.href].map((each) => handler({ url: each, method: 'GET' })))
  if (shown!.status !== 200) return false
  if (there!.status !== 200) return there!.status === 413
  return !Buffer.from(await shown!.arrayBuffer()).equals(Buffer.from(await there!.arrayBuffer()))
}
```

- Что делает: берёт файл commit-а и файл с диска тем же обработчиком, что отдаёт их окну, и сравнивает байты. Файл с диска больше 8 MB считается другим.
- Почему здесь: политика безопасности окна не даёт ему читать `worfy-image://` кодом, только показывать. Поэтому ответ даёт main, через новый канал `images.differsOnDisk`.
- Без него: пришлось бы предупреждать при каждом открытии или молчать о старой версии.
- Требование: [Что делаем](../issues/415-evidence-открыть-файл-которого-нет-на-диске.md#что-делаем)
- Риски и пробелы test-ов: оба файла читаются целиком, до 8 MB каждый, но только после нажатия. Test идёт на настоящем git-репозитории, чья папка отстала от main. Копию файла из commit-а на диск ticket писать не велит, поэтому кнопка открывает то, что лежит в папке.

## 4. Новый commit не трогает то, на что человек смотрит

Code: `src/renderer/canvas/nodes/EvidencePreview.tsx:53-60` · key lines: 53, 57, 60

```ts
  const [shownCommit, setShownCommit] = useState(commit)
  /** The address that did not load, and why. */
  const [failure, setFailure] = useState<{ src: string; reason: string } | null>(null)
  const src = evidenceFileAt(projectId, evidencePath, shownCommit)
  const reason = failure !== null && failure.src === src ? failure.reason : null
  // Another try in the new commit for a file that did not load; and a preview drawn from the folder, before the
  // workflow model said which commit its lines are of, goes to that commit.
  if (shownCommit !== commit && (reason !== null || shownCommit === null)) setShownCommit(commit)
```

- Что делает: строка и её превью помнят commit, с которым их нарисовали, поэтому ссылка строки сравнивает диск с тем файлом, что виден. На новый commit переходят, только если файл не загрузился или commit раньше не был известен.
- Почему здесь: ticket называет этот файл. Раньше commit входил в `key` превью, и React создавал его заново.
- Без него: любой commit в main закрывал бы скриншот и начинал клип сначала; а без условия `reason !== null` пропала бы вторая попытка после «File not found».
- Требование: [Что делаем](../issues/415-evidence-открыть-файл-которого-нет-на-диске.md#что-делаем)
- Риски и пробелы test-ов: файл, изменённый новым commit-ом, виден только при следующем открытии матрицы. Настоящее воспроизведение клипа проверяется не здесь: test смотрит, что элемент `<video>` и его адрес те же.

## 5. Список узнаёт о каждой сохранённой картинке

Code: `src/main/results/card-pictures.ts:588-591` · key lines: 591

```ts
    // The tile may have left the screen while the file was written: the job has ended then, but the picture is there.
    this.failures.delete(this.failureKey(job))
    job.end(true, false)
    this.changed(job.projectId)
```

- Что делает: после записи файла сообщает списку всегда, даже когда работа уже закончилась, потому что страница плитки исчезла.
- Почему здесь: ticket называет `capture`. Раньше сообщал `end`, а он во второй раз ничего не делает.
- Без него: окно не получает страницу снова (картинка уже есть), и плитка стоит пустой до другого события.
- Требование: [Что делаем](../issues/415-evidence-открыть-файл-которого-нет-на-диске.md#что-делаем)
- Риски и пробелы test-ов: страница в test-е — подделка; настоящий `<webview>` не запускался.

## Проверить себя


### 1. Почему сравнивает main, а не окно?
Ответ: окну политика безопасности разрешает `worfy-image://` только в картинках и видео, прочитать байты кодом оно не может. main читает оба файла тем же обработчиком, что их и отдаёт.
Строки: `src/main/images/protocol.ts:900-907`

### 2. Commit пришёл, пока main ещё выясняет, почему файл прошлого commit-а не загрузился. Что покажет превью?
Ответ: попробует файл нового commit-а. Причина приходит вместе с адресом, к которому относится; превью видит, что показанный commit уже не последний, и переходит на новый.
Строки: `src/renderer/canvas/nodes/EvidencePreview.tsx:53-60`

### 3. Почему о картинке сообщает `capture`, а не конец работы?
Ответ: работа кончается раньше, если страница исчезла во время записи, и второй конец ничего не делает. А файл уже на диске.
Строки: `src/main/results/card-pictures.ts:588-591`

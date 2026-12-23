# Code story — worfy-polish 340: Changes теряет набранный текст и пишет комментарию чужой commit

Kind: pr · Epic: worfy-polish · Ticket: 340 · PR: - · Language: ru

## 1. Что было не так

Другой Ticket в Changes стирал набранный текст. Комментарий, начатый на одном commit-е, сохранялся с другим. Правка отправленного
комментария пропадала молча. С `log.showSignature` commit-ы читались неверно.

- Требование: [Что происходит](../issues/340-changes-теряет-и-путает-комментарии.md#что-происходит)

## 2. Набранное живёт у Ticket-а, а не у экрана

Code: `src/renderer/changes/open.ts:128-133` · key lines: 129, 131

```ts
export function changeWriting(projectId: string, subject: ChangesSubject, change: (now: ChangesWriting) => Partial<ChangesWriting>): void {
  useChangesView.setState((state) => {
    const now = changesWritingFor(state.writing, projectId, subject)
    return { writing: { ...state.writing, [scopeKeyOf(projectId, subject)]: { ...now, ...change(now) } } }
  })
}
```

- Что делает: меняет запись одного Ticket-а в store окна: popover, сообщение, «To», идущий Send и его ошибку. Экран этого Ticket-а при этом может быть не показан.
- Почему здесь: `open.ts` назван в «Где в коде», scope уже хранится в нём.
- Без него: смена Ticket-а размонтировала бы экран вместе с текстом, а Send, который закончился позже, не убрал бы отправленное сообщение.
- Требование: [Что делаем](../issues/340-changes-теряет-и-путает-комментарии.md#что-делаем)
- Риски и пробелы test-ов: это память окна; reload и перезапуск текст теряют. Send, который не ответит никогда, держит tray этого Ticket-а закрытым до reload.

## 3. Место записано при открытии

Code: `src/renderer/changes/line-comments.tsx:335-353` · key lines: 335, 340, 345, 353

```tsx
    const repo = facts(entry.repo)
    const comment: CodeComment = {
      kind: 'code',
      id: newId(),
      path: entry.file.path,
      repository: repo.repository,
      side,
      startLine: from,
      endLine: end,
      code: code.join('\n'),
      commit: repo.commit(side, entry.file),
      subject: { kind: 'ticket', epic: subject.epic, number: nn(subject.num) },
      worktree: repo.worktree,
      branch: repo.branch,
      text: '',
      images: [],
      at: Date.now(),
    }
    putPopover({ comment, kind: 'new', key, text: '', images: [], reading: 0, error: null, was: { text: '', images: 0 }, lineChanged: false })
```

- Что делает: popover сразу держит готовый комментарий: repository, commit, сторону и строки. Save добавляет текст и изображения.
- Почему здесь: `line-comments.tsx` назван в «Где в коде».
- Без него: Save брал бы commit из scope, который выбран сейчас, а строки — из прежнего.
- Требование: [Что делаем](../issues/340-changes-теряет-и-путает-комментарии.md#что-делаем)
- Риски и пробелы test-ов: выбор commit-а, возврат на All changes и файл, которого в commit-е нет, проверены в jsdom, не в окне.

## 4. Refresh переносит popover как сохранённый комментарий

Code: `src/renderer/changes/line-comments.tsx:606-613` · key lines: 606, 607, 610

```tsx
    const openNow = open === null ? null : inThisRead(open.comment)
    if (open !== null && openNow !== null) putPopover({ ...open, comment: openNow === 'lost' ? open.comment : openNow, lineChanged: openNow === 'lost' })
    const ids = { lost: [] as string[], found: [] as string[] }
    for (const comment of drafts) {
      const now = inThisRead(comment)
      if (now === null) continue
      ;(now === 'lost' ? ids.lost : ids.found).push(comment.id)
      if (now !== 'lost' && now !== comment) addDraft(key, now)
```

- Что делает: `inThisRead` одна для popover-а и для сохранённых комментариев. Она даёт новые строки и commit, `lost` или null, если чтение этих строк не показывает.
- Почему здесь: ticket просит переносить popover так же, как сохранённые комментарии; их перенос уже был в `onFileRead`.
- Без него: после Refresh popover остался бы на старом номере строки.
- Требование: [Что делаем](../issues/340-changes-теряет-и-путает-комментарии.md#что-делаем)
- Риски и пробелы test-ов: файл, которого нет в новом списке, не читается. Popover тогда остаётся на прежнем commit-е и строках.

## 5. Правка комментария, который уже ушёл

Code: `src/renderer/changes/line-comments.tsx:409-422` · key lines: 409, 418, 419, 422

```tsx
    if (stillWaits(open)) {
      if (locked) {
        putPopover({ ...open, error: 'Send is taking this comment with the text it had; it cannot change now.' })
        return
      }
      editDraft(storeKey, open.comment.id, written)
      putPopover(null)
      return
    }
    if (open.kind === 'edit') {
      putPopover({ ...open, kind: 'gone', error: NOT_WAITING })
      return
    }
    const comment: CodeComment = { ...open.comment, ...written, id: open.kind === 'gone' ? newId() : open.comment.id, at: Date.now() }
```

- Что делает: пока комментарий ждёт отправки, Save меняет его. Если его уже нет, первый Save оставляет popover и говорит об этом, второй добавляет комментарий с новым id.
- Почему здесь: `line-comments.tsx` назван в «Где в коде».
- Без него: `editDraft` не нашёл бы комментарий, popover закрылся бы, и правка пропала бы.
- Требование: [Что делаем](../issues/340-changes-теряет-и-путает-комментарии.md#что-делаем)
- Риски и пробелы test-ов: × и Clear в tray ведут сюда же. Отправленный и удалённый комментарий popover не различает, сообщение называет оба случая.

## 6. Popover остаётся на виду

Code: `src/renderer/changes/line-comments.tsx:687-694` · key lines: 689, 692, 693

```tsx
    const find = () => {
      const hunks = Array.from(box.querySelectorAll<HTMLElement>('[data-testid="changes-hunk"]')).filter((each) => each.dataset.key === rowKey)
      setRow(hunks.map((hunk) => hunk.querySelector(rowAt)).find((cell) => cell !== null) ?? null)
    }
    find()
    const drawn = new MutationObserver(find)
    drawn.observe(box, { childList: true, subtree: true })
    return () => drawn.disconnect()
```

- Что делает: следит, нарисована ли строка popover-а. Пока её нет, popover стоит вверху экрана, потом возвращается под строку.
- Почему здесь: ticket просит, чтобы причина была в popover-е; popover без нарисованной строки был прозрачным.
- Без него: после Refresh или возврата к Ticket-у текст был бы в store, но не на экране.
- Требование: [Что делаем](../issues/340-changes-теряет-и-путает-комментарии.md#что-делаем)
- Риски и пробелы test-ов: место проверено по стилю popup-а в jsdom с подставленными размерами, глазами — нет.

## 7. «To» держится за написанное

Code: `src/renderer/changes/line-comments.tsx:240-244` · key lines: 240, 241, 243

```tsx
  const isWritten = all.length > 0 || general.trim() !== '' || (popover !== null && isUnsaved(popover))
  const holds = target !== null && target.nodeId !== chosen && isWritten ? target.nodeId : null
  useEffect(() => {
    if (holds !== null) write({ to: holds })
  }, [holds, write])
```

- Что делает: закрепляет показанную Session, когда у неё есть комментарии, текст в поле или несохранённый popover.
- Почему здесь: ticket просит не терять текст; review показал, что после возврата он уходил бы другой Session, которую main выбрал за это время.
- Без него: сообщение, набранное одному агенту, ушло бы другому.
- Требование: [Что делаем](../issues/340-changes-теряет-и-путает-комментарии.md#что-делаем)
- Риски и пробелы test-ов: текст стёрли, но Ticket не покидали — «To» остаётся закреплённым. При следующем открытии Ticket-а с пустым tray снова выбор main.

## 8. Один Send на Session

Code: `src/renderer/changes/open.ts:119-125` · key lines: 119, 125

```ts
export const sendKeyOf = (projectId: string, nodeId: string): string => `${projectId}/${nodeId}`

/**
 * Whether a Send of any Ticket is on its way to the Session: it takes every comment the Session holds, those of the
 * other Tickets too, so none of them can be sent, changed or moved until it ends.
 */
export const isSendingTo = (writing: ChangesViewState['writing'], key: string): boolean => Object.values(writing).some((each) => each.sending === key)
```

- Что делает: Send любого Ticket-а запирает свою Session для всех: Send, «To», правку и удаление комментариев.
- Почему здесь: Send берёт все комментарии Session, а записан он у своего Ticket-а в `open.ts`.
- Без него: два Ticket-а с одним Orchestrator-ом отправили бы одни комментарии дважды.
- Требование: [Что делаем](../issues/340-changes-теряет-и-путает-комментарии.md#что-делаем)
- Риски и пробелы test-ов: Send из поля самой Session этого lock-а не знает; так было и раньше.

## 9. Настройки git человека

Code: `src/main/changes/git.ts:81-85` · key lines: 83, 84

```ts
export const READ_CONFIG = [
  ...['-c', 'core.quotePath=false', '-c', 'diff.autoRefreshIndex=false', '-c', 'core.fsmonitor=false'],
  ...['-c', 'log.showSignature=false', '-c', 'log.showRoot=true', '-c', 'i18n.logOutputEncoding=UTF-8'],
  ...['-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.srcPrefix=a/', '-c', 'diff.dstPrefix=b/', '-c', 'diff.submodule=short', '-c', 'diff.ignoreSubmodules=untracked'],
] as const
```

- Что делает: возвращает к значениям по умолчанию настройки, с которыми git печатает не то, что читает parser.
- Почему здесь: `READ_CONFIG` назван в «Где в коде»; ticket просит проверить и соседние настройки.
- Без него: подпись попадала бы в hash commit-а, а имена в другой кодировке читались бы неверно.
- Требование: [Что делаем](../issues/340-changes-теряет-и-путает-комментарии.md#что-делаем)
- Риски и пробелы test-ов: `diff.mnemonicPrefix` виден test-у только там, где git создаёт ссылки, не на Windows.

## 10. Как проверено

- Первая версия: до правки красные 16 из 18 новых test-ов `changes-tray` и семь случаев настроек git, exit 1.
- После review: до правки красные 14 новых test-ов `changes-tray` и случай `diff.ignoreSubmodules`, exit 1. Теперь exit 0, с `--repeats 9` тоже.
- 54 mutant-а красные. Четыре сначала выжили: два правила оказались лишними и убраны, двум добавлены проверки.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. e2e и настоящее окно не запускались.

## Проверить себя

### 1. Комментарий начат на рабочем дереве, потом выбран commit. На что он ляжет?
Ответ: на рабочее дерево. Commit записан при открытии popover-а, выбор scope его не меняет.
Строки: `src/renderer/changes/line-comments.tsx:335-353`

### 2. Почему второй Save правки берёт новый id?
Ответ: прежний id у отправленного комментария. С ним новый комментарий занял бы место отправленного на строке.
Строки: `src/renderer/changes/line-comments.tsx:409-422`

### 3. Send начат, открыт другой Ticket. Где он закончится?
Ответ: в записи своего Ticket-а: сообщение уберётся там, текст другого Ticket-а не изменится.
Строки: `src/renderer/changes/open.ts:128-133`

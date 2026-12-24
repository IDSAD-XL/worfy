# Code story — worfy-polish 384: Отправленный комментарий в Changes стоит под своей строкой, а не под тем же номером в другом diff

Kind: pr · Epic: worfy-polish · Ticket: 384 · PR: - · Language: ru

## 1. Что было не так

Комментарий рисовался под любой строкой со своим номером. В другом scope под этим номером другая строка, а после правок агента и Refresh отправленный
оставался на старом номере: он не хранил ни commit, ни текст своих строк, искать его было не по чему.

- Требование: [Что происходит](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#что-происходит)

## 2. Одно правило: чей commit показан

Code: `src/renderer/changes/line-comments.tsx:164-170` · key lines: 167, 168, 169

```tsx
function commitShown(comment: Pick<Placed, 'side' | 'commit'>, entry: FileEntry, { scope, scopes, lists, headsKey }: Shown): { commit: string | null } | null {
  const scoped = scopes.find((each) => each.repo === entry.repo)
  const list = lists?.find((each) => each.repo === entry.repo)
  const commit = commitOf(scope, comment.side, entry.file, scoped, list)
  const follows = comment.side === 'new' && (scope.kind === 'all' || scope.kind === 'compare') && (comment.commit === null || seenHead(headsKey, entry.repo, comment.commit))
  return comment.commit === commit || follows ? { commit } : null
}
```

- Что делает: отвечает, на каком commit-е view показывает строки комментария; `null` — на этой стороне другой commit.
- Почему здесь: условие стояло внутри `onFileRead` и работало только для поиска. Ticket просит рисовать по тем же правилам, поэтому оно вынесено и спрашивается в трёх местах: рисование, поиск, нажатие в tray.
- Без него: в Commit под строкой 3 стоит комментарий, написанный к строке 3 рабочего дерева.
- Требование: [Что делаем](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#что-делаем)
- Риски и пробелы test-ов: комментарий на старой стороне All changes пропадает из diff-а, когда ветка получила новый merge-base: старая сторона за файлом не следует. Неотправленный остаётся в tray.

## 3. Старая сторона Commit

Code: `src/renderer/changes/line-comments.tsx:180-185` · key lines: 181, 184

```tsx
function isLastLine(comment: Pick<Placed, 'side' | 'code'>, text: string): boolean {
  if (comment.side === 'new') return true
  const bare = (line: string) => line.replace(/\s+/gu, '')
  const last = comment.code.split(/\r?\n/u).at(-1) ?? ''
  return bare(text) === bare(last) || (last.length >= SENT_LINE_CHARS && bare(text).startsWith(bare(last)))
}
```

- Что делает: на старой стороне сверяет текст последней строки, пробелы не считаются.
- Почему здесь: `commitOf` в этом же файле называет обе стороны Commit самим commit-ом, а старая сторона Uncommitted называется HEAD. Когда это один commit, по имени их не различить.
- Без него: комментарий к удалённой строке из Commit стоит под чужой строкой в Uncommitted.
- Требование: [Готово, когда](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#готово-когда)
- Риски и пробелы test-ов: одинаковый текст под тем же номером в обоих scope не различается. Нажатие в tray текст не сверяет.

## 4. Отправленный ищется вместе с неотправленными

Code: `src/renderer/changes/line-comments.tsx:656-663` · key lines: 658, 660, 661, 662

```tsx
    changeSentLines(sentTo, (each) => {
      if (!isPlaced(each)) return each
      const now = inThisRead(each, sentCodeLine)
      // At its commit it was not looked for: whether the file still has its lines stays as it was.
      if (now === null || (now === each && each.commit !== null)) return each
      if (now === 'lost') return each.lost === true ? each : { ...each, lost: true }
      return now === each && each.lost !== true ? each : { ...now, lost: false }
    })
```

- Что делает: ищет каждый отправленный той же `inThisRead`, переносит найденный и запоминает, что строк нет.
- Почему здесь: это место, где после Refresh уже искались неотправленные; ticket просит одну функцию. `lost` хранится в записи, а не в памяти view, чтобы комментарий не вернулся под чужую строку после restart.
- Без него: отправленный остаётся на старом номере.
- Требование: [Что делаем](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#что-делаем)
- Риски и пробелы test-ов: длинный комментарий ищется по последним 20 строкам, 200 символов каждой. Правку выше них поиск не заметит.

## 5. Что рисуется под строкой

Code: `src/renderer/changes/line-comments.tsx:712-718` · key lines: 713, 715, 717

```tsx
    const gone = sent.filter((each) => {
      if (!isOnNumber(each) || mine.some((draft) => draft.id === each.id)) return false
      // Of a build before ticket 384: nothing to check it by.
      if (!isPlaced(each)) return true
      const at = shownAt(each)
      return at !== null && (each.lost !== true || isAtItsCommit(each, at))
    })
```

- Что делает: рисует отправленный, если его commit показан и его строки не потеряны; на самом его commit-е — всегда.
- Почему здесь: `renderBelow` названа в ticket-е как место ошибки.
- Без него: комментарий к удалённым строкам стоял бы под тем, что теперь на их месте.
- Требование: [Готово, когда](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#готово-когда)
- Риски и пробелы test-ов: запись прежней версии проверить нечем, она рисуется по номеру в любом scope.

## 6. Что сознательно не меняли

- Поиск идёт только после Refresh и только в том view, где его нажали. До него комментарий, который следует за файлом, рисуется под прежним номером.
- Открытый popover по-прежнему встаёт у строки со своим номером и в другом scope.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/changes-tray.test.tsx -t 'stands under its own line' --repeats 9` exit 0
- `gate fast` exit 0
- 20 mutant-ов правил красные. Windows, Electron и e2e не запускались.

## Проверить себя

### 1. Почему потерянный комментарий всё же рисуется в Commit, на котором он сделан?
Ответ: Строки commit-а не меняются: там под его номером стоит его строка. Потеряна она только в файле, каким он стал позже.
Строки: `src/renderer/changes/line-comments.tsx:712-718`

### 2. Почему комментарий на старом HEAD не исчезает из All changes, как только агент сделал commit?
Ответ: Он на новой стороне и на HEAD, который view уже читал, значит следует за файлом: виден под прежним номером, пока Refresh не найдёт его строку.
Строки: `src/renderer/changes/line-comments.tsx:164-170`

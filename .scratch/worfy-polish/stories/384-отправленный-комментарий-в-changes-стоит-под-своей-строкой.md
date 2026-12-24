# Code story — worfy-polish 384: Отправленный комментарий в Changes стоит под своей строкой, а не под тем же номером в другом diff

Kind: pr · Epic: worfy-polish · Ticket: 384 · PR: - · Language: ru

## 1. Что было не так

Комментарий рисовался под любой строкой со своим номером. В другом scope под этим номером другая строка, а после правок агента и Refresh отправленный
оставался на старом номере: он не хранил ни commit, ни текст своих строк, искать его было не по чему.

- Требование: [Что происходит](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#что-происходит)

## 2. Одно правило: чей commit показан

Code: `src/renderer/changes/line-comments.tsx:168-174` · key lines: 171, 172, 173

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
- Риски и пробелы test-ов: каждый новый scope надо добавить сюда и в `commitOf`; test-ы проходят All changes, Commit и Uncommitted, Compare against отдельно не проверен.

## 3. Под своим номером стоит своя строка

Code: `src/renderer/changes/line-comments.tsx:198-204` · key lines: 200, 201, 202, 203

```tsx
function isShownAt(comment: Placed & Pick<SentLine, 'lost'>, entry: FileEntry, view: Shown, text: string | undefined): boolean {
  const shown = commitShown(comment, entry, view)
  const isItsText = text !== undefined && isLastLine(comment.code, text)
  if (comment.lost === true) return shown !== null && isAtItsCommit(comment, shown) && isItsText
  if (comment.side === 'new' || text === undefined) return shown !== null
  return isItsText && (shown !== null || view.scope.kind === 'all' || view.scope.kind === 'compare')
}
```

- Что делает: по commit-у и тексту строки решает, рисовать ли комментарий и вести ли к нему нажатие в tray. `text` нет, пока файл не прочитан: тогда решает commit.
- Почему здесь: одного commit-а на старой стороне мало. Старая сторона Commit и Uncommitted может называться одним commit-ом при разных строках, а в All changes после rebase merge-base другой при той же строке.
- Без него: комментарий к удалённой строке из Commit стоит под чужой строкой в Uncommitted, а после rebase исчезает из All changes.
- Требование: [Готово, когда](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#готово-когда)
- Риски и пробелы test-ов: сверяется только последняя строка диапазона. Одинаковый текст под тем же номером не различается.

## 4. Когда искать не надо

Code: `src/renderer/changes/line-comments.tsx:668-669` · key lines: 668, 669

```tsx
      const isOther = kept.some((line, index) => lines.has(from + index) && asKept(lines.get(from + index)!) !== line)
      if (isAtItsCommit(comment, here) && (comment.side === 'old' || !isOther)) return comment
```

- Что делает: комментарий на commit-е, который показан, остаётся на месте, если там нет другого текста.
- Почему здесь: строки commit-а не меняются, а поиск мог увести комментарий на такую же строку в другом месте. Но файл из списка «без правок» может быть прочитан уже после правки агента, и тогда на его месте другой текст.
- Без него: без условия `isOther` комментарий остаётся под чужой строкой без «Line changed».
- Требование: [Что делаем](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#что-делаем)
- Риски и пробелы test-ов: на старой стороне поиска на своём commit-е нет совсем: другой текст там принадлежит другому scope.

## 5. Отправленный ищется вместе с неотправленными

Code: `src/renderer/changes/line-comments.tsx:680-687` · key lines: 682, 684, 685, 686

```tsx
    changeSentLines(sentTo, (each) => {
      if (!isPlaced(each)) return each
      const now = inThisRead(each, sentCodeLine)
      // At its commit, its lines not looked for: whether the file still has its lines stays as it was.
      if (now === null || (now === each && each.commit !== null)) return each
      if (now === 'lost') return each.lost === true ? each : { ...each, lost: true }
      return now === each && each.lost !== true ? each : { ...now, lost: false }
    })
```

- Что делает: ищет каждый отправленный той же `inThisRead`, переносит найденный и запоминает, что строк нет.
- Почему здесь: это место, где после Refresh уже искались неотправленные; ticket просит одну функцию. `lost` хранится в записи, а не в памяти view, чтобы комментарий не вернулся под чужую строку после restart.
- Без него: отправленный остаётся на старом номере.
- Требование: [Что делаем](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#что-делаем)
- Риски и пробелы test-ов: длинный комментарий ищется по последним 20 строкам, 200 символов каждой. Правку выше них поиск не заметит, а из одинаковых блоков выберет ближний.

## 6. Что рисуется под строкой

Code: `src/renderer/changes/line-comments.tsx:737-743` · key lines: 737, 738, 740, 742

```tsx
    const isHere = (each: Placed & Pick<SentLine, 'lost'>) => isShownAt(each, entry, { scope, scopes, lists, headsKey }, line.text)
    const drafts = mine.filter((each) => isOnNumber(each) && isHere(each))
    const gone = sent.filter((each) => {
      if (!isOnNumber(each) || mine.some((draft) => draft.id === each.id)) return false
      // Of a build before ticket 384: nothing to check it by.
      return !isPlaced(each) || isHere(each)
    })
```

- Что делает: рисует под строкой оба вида комментариев по одному правилу. Отправленный, который снова ждёт отправки, рисуется только как неотправленный.
- Почему здесь: `renderBelow` названа в ticket-е как место ошибки.
- Без него: комментарий к удалённым строкам стоял бы под тем, что теперь на их месте.
- Требование: [Готово, когда](../issues/384-отправленный-комментарий-в-changes-стоит-под-своей-строкой.md#готово-когда)
- Риски и пробелы test-ов: запись прежней версии проверить нечем, она рисуется по номеру в любом scope.

## 7. Что сознательно не меняли

- Поиск идёт только после Refresh и только в том view, где его нажали. До него комментарий, который следует за файлом, рисуется под прежним номером.
- Открытый popover по-прежнему встаёт у строки со своим номером и в другом scope.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/changes-tray.test.tsx -t 'stands under its own line' --repeats 9` exit 0
- `gate fast` exit 0 на первом раунде; после review — test-ы changes и quote, typecheck и lint, exit 0
- Mutant-ы: 20 в первом раунде и 19 после review, все красные. Windows, Electron и e2e не запускались.

## Проверить себя

### 1. Почему потерянный комментарий всё же рисуется в Commit, на котором он сделан?
Ответ: Строки commit-а не меняются: там под его номером стоит его строка, и текст это подтверждает. Потеряна она только в файле, каким он стал позже.
Строки: `src/renderer/changes/line-comments.tsx:198-204`

### 2. Почему комментарий на старом HEAD не исчезает из All changes, как только агент сделал commit?
Ответ: Он на новой стороне и на HEAD, который view уже читал, значит следует за файлом: виден под прежним номером, пока Refresh не найдёт его строку.
Строки: `src/renderer/changes/line-comments.tsx:168-174`

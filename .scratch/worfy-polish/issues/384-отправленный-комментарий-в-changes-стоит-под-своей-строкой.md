# 384 — Отправленный комментарий в Changes стоит под своей строкой, а не под тем же номером в другом diff

Type: task
Status: done 2026-12-24T09:50Z
PR: #3384
Branch: worfy-polish/384
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24

Кто: агент. Глубина review — `medium`.

## Что происходит

Отправленный комментарий к строке остаётся в Changes бледным («sent to <Session>»). Он хранит путь, сторону и номера строк, но не commit
(`src/renderer/changes/sent-lines.ts`), и рисуется под любой строкой с этим номером (`line-comments.tsx`, `renderBelow`). Поэтому:

1. После правок агента и Refresh строки сдвинулись, а отправленный комментарий стоит под чужой строкой. Ещё не отправленные ищутся заново
   (`onFileRead`), отправленные — нет.
2. В другом scope (Commit, Uncommitted, Compare against) тот же номер — другая строка другого commit-а. Там стоят и отправленные, и ещё не отправленные.

## Что делаем

- Отправленный комментарий хранит то же, по чему ищут неотправленный: commit и текст своих строк. После Refresh он переезжает со строками по тем же
  правилам, одной функцией с неотправленными. Строк больше нет — он под diff-ом не рисуется.
- Комментарий рисуется под строкой только там, где view показывает на этой стороне его commit, либо где он следует за файлом (новая сторона
  All changes и Compare against, как в `onFileRead`). Неотправленный, который в этом scope не виден, остаётся в tray, и нажатие на него ведёт себя, как сейчас
  для файла, которого нет в scope.
- Запись прежней версии без commit-а читается и рисуется, как сейчас: выбросить её нельзя, проверить нечем.
- Предел `SENT_LINES_KEPT` прежний. Текст строк хранится с тем же пределом длины, что у неотправленного.

## Готово, когда

- [x] Test: после Refresh со сдвигом на две строки отправленный комментарий стоит под своей строкой; строки удалены — его нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes-tray.test.tsx` exit 0 · mac - · 37325663ae550bc5cb63a9d8cdea79ccae8ed9a3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes- test/unit/quote test/unit/masking-quote test/contract/agent-quote test/contract/changes-` exit 0 · mac - · 0679849f6f34e4810f5f5514cbef40d58121c704
- [x] Test: в scope Commit под тем же номером нет ни отправленного, ни неотправленного комментария к другому commit-у; в tray неотправленный есть.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes-tray.test.tsx` exit 0 · mac - · 37325663ae550bc5cb63a9d8cdea79ccae8ed9a3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes- test/unit/quote test/unit/masking-quote test/contract/agent-quote test/contract/changes-` exit 0 · mac - · 0679849f6f34e4810f5f5514cbef40d58121c704
- [x] Test: запись без commit-а из хранилища прежней версии читается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes-tray.test.tsx` exit 0 · mac - · 37325663ae550bc5cb63a9d8cdea79ccae8ed9a3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes- test/unit/quote test/unit/masking-quote test/contract/agent-quote test/contract/changes-` exit 0 · mac - · 0679849f6f34e4810f5f5514cbef40d58121c704
- [x] Прежние test-ы Changes зелёные, mutant-ы красные. Страница фичи Changes говорит то же, что код.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 37325663ae550bc5cb63a9d8cdea79ccae8ed9a3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes- test/unit/quote test/unit/masking-quote test/contract/agent-quote test/contract/changes-` exit 0 · mac - · 0679849f6f34e4810f5f5514cbef40d58121c704
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3382 · - - · d892c6f8261694a32e41910c3f3230cdab1fe291

## Где в коде

- `src/renderer/changes/line-comments.tsx`, `sent-lines.ts`
- страница Changes в `docs/features/`

## Итог

**Отправленный комментарий едет со своей строкой.** Он хранит commit и текст строк. После Refresh его ищет та же функция, что и неотправленные
(`inThisRead` в `line-comments.tsx`): нашёлся — переехал и взял commit нового чтения, строк больше нет — под diff-ом не рисуется, в том числе после
restart. Строки вернулись — следующий Refresh его вернёт. Ушёл с меткой «Line changed» — не рисуется сразу.

**Чужой номер в другом scope больше не свой.** Одно правило, `commitShown`, решает и рисование, и поиск: view показывает на этой стороне commit
комментария, либо комментарий следует за файлом (новая сторона All changes и Compare against). Неотправленный остаётся в tray, нажатие на него в таком
scope никуда не ведёт. До первого Refresh комментарий, который следует за файлом, рисуется под своим прежним номером, как и раньше.

**Старая сторона Commit.** Её строки принадлежат родителю, а назван сам commit. Если он же HEAD, старая сторона Uncommitted называется так же, но строки
там другие. Поэтому на старой стороне сверяется ещё и текст последней строки, без учёта пробелов. По нему же комментарий остаётся на старой стороне
All changes и Compare against, когда после rebase или merge сменился merge-base. Нажатие в tray сверяет то же, что рисование.

**Предел длины.** Ticket просил «тот же, что у неотправленного», но у того предела нет: текст хранится целиком. 200 отправленных на Ticket с целыми
файлами заняли бы localStorage, поэтому хранятся последние 20 строк, по 200 символов каждой. По ним комментарий и ищется: стоит он под последней строкой.
Два следствия оставлены: из двух блоков, одинаковых в этих пределах, поиск может выбрать чужой; полный список одного Ticket-а — до 800 тысяч символов текста.

**Комментарий на commit-е, который view и показывает, остаётся на месте:** строки commit-а не меняются, а поиск мог увести его на такую же строку в
другом месте. Это касается и неотправленных. Если на его месте на новой стороне другой текст, он ищется как все: список назвал файл чистым, а прочитан
файл уже после правки агента.

**Запись прежней версии** читается и рисуется по номеру, как раньше.

**Осталось.** Открытый popover в другом scope по-прежнему встаёт у строки с тем же номером. Поиск идёт только после Refresh: view, открытый заново
после commit-а агента, до Refresh показывает комментарий под прежним номером. Windows, Electron и e2e не запускались.

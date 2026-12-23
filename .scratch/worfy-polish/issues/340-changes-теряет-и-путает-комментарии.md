# 340 — Changes теряет набранный текст и пишет комментарию чужой commit

Type: task
Status: done 2026-12-23T17:42Z
PR: #3334
Branch: worfy-polish/340
Blocked by: —
Source: поиск дефектов 2026-12-23 на 68c2c060f; воспроизведено красными test-ами

Кто: агент. Глубина review — `medium`.

## Что происходит

1. В Changes набраны общее сообщение внизу или комментарий к строке, не сохранены. Человек открыл Changes другого Ticket-а и вернулся:
   текста нет. Он лежит в `useState` (`src/renderer/changes/line-comments.tsx`), а смена Ticket-а размонтирует экран.
2. Popover открыт на строке из рабочего дерева, человек выбрал Commit в меню scope и нажал Save: строка прежняя, а в комментарии
   записан выбранный commit. То же после Refresh: старый номер строки и новый commit. Файла в выбранном commit-е нет — Save молчит.
3. Edit у неотправленного комментария, текст изменён, нажат Send внизу, потом Save: агент получил старый текст, popover закрылся,
   правка пропала.
4. С `log.showSignature=true` в настройках git подписанные commit-ы читаются неверно: git печатает текст подписи в stdout, а
   `parseCommits` принимает его за часть hash-а.

## Что делаем

- Оба текста хранятся по Ticket-у в store окна, как уже хранится scope. Отправленный, сохранённый или отменённый текст уходит.
- Popover запоминает commit, repository и строки при открытии и сохраняется на них. Refresh переносит его так же, как сохранённые
  комментарии. Не вышло — текст остаётся, причина в popover-е. Образец правила — Review mode (тикет 327).
- Save правки, чей черновик уже отправлен: popover остаётся и говорит об этом; текст можно сохранить новым комментарием.
- `-c log.showSignature=false` в `READ_CONFIG`. Проверить соседние настройки, которые меняют вывод команд чтения.

## Готово, когда

- [ ] Test-ы на каждый из случаев 1–3, случай «файла нет в commit-е» тоже.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes-tray.test.tsx --repeats 9` exit 0 · mac - · d05aeeb600e88fbcfb67c77c8291e127e1e73eed
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes-tray.test.tsx test/unit/changes-git.test.ts --repeats 9` exit 0 · mac - · 2d12f9f61142e861cda96b960c6c33a9b266aa56
- [ ] Contract test с подписью в выводе git; настоящий ключ не нужен, если подпись можно подставить.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts -t "settings of the person" --repeats 9` exit 0 · mac - · d05aeeb600e88fbcfb67c77c8291e127e1e73eed
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts -t "settings of the person" --repeats 9` exit 0 · mac - · 2d12f9f61142e861cda96b960c6c33a9b266aa56
- [ ] `docs/features/` о Changes обновлена. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutate.py` 33 mutants, each run of the tests exit 1; docs/features/changes.md in the same commit · mac - · d05aeeb600e88fbcfb67c77c8291e127e1e73eed
  - evidence: test-run pass · `python3 mutate.py` 54 mutants, each run of the tests exit 1; docs/features/changes.md in the same commit · mac - · 2d12f9f61142e861cda96b960c6c33a9b266aa56
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3330 · - - · 29732502514afa727cc7a442324ee8999b540c86

## Где в коде

- `src/renderer/changes/line-comments.tsx`, `src/renderer/changes/ChangesView.tsx`, `src/renderer/changes/open.ts`
- `src/renderer/session/quote-store.ts` — `editDraft`
- `src/main/changes/git.ts` — `READ_CONFIG`

## Итог

- **Текст у своего Ticket-а.** Несохранённый комментарий и общее сообщение лежат в store окна рядом со scope (`ChangesWriting`,
  `src/renderer/changes/open.ts`). Там же «To» и идущий Send. Reload окна и перезапуск worfy несохранённый текст теряют, как и scope.
- **Место комментария.** Popover держит готовый комментарий с repository, commit-ом и строками. Save пишет на них, даже если в выбранном
  scope файла нет. Refresh переносит popover той же функцией, что и сохранённые комментарии. Строк больше нет — popover говорит
  «Line changed», Save оставляет комментарий на прежнем месте с этой пометкой.
- **Popover на виду.** После Refresh он был прозрачным, пока его строка не нарисована: kit спрашивал место один раз, при открытии. Теперь он
  стоит вверху экрана и возвращается под строку, когда она нарисована.
- **Правка ушедшего комментария.** Первый Save (и Delete) говорит, что комментарий уже отправлен или удалён; второй Save сохраняет текст новым.
  × и Clear в tray говорят это сразу и набранную правку не закрывают.
- **«To» держится за написанное.** Комментарий, текст в поле и несохранённый popover закрепляют Session, которой их пишут, даже если «To» не
  трогали. При возврате к Ticket-у «To» остаётся, только пока там что-то ждёт; иначе снова выбор main, и выбранная руками Session тоже
  забывается. Session ушла из списка — текст закрепляется за той, что показана вместо неё.
- **Один Send на Session.** Send забирает все комментарии Session, в том числе других Ticket-ов. Пока он идёт, Changes другого Ticket-а с той же
  Session в «To» заперт, кроме поля. Lock назван Node-ом, а не ключом store: ключ меняется, когда Session сообщает свой id.
- **Изображение.** Считается читаемым с момента вставки, а не после старта Session. Save, ⌘↵ и Escape до конца чтения его не теряют;
  в другой комментарий, открытый за это время, оно не попадает.
- **Настройки git.** Кроме `log.showSignature` проверены соседние. Ответ меняли ещё восемь: `log.showRoot`, `i18n.logOutputEncoding`,
  `diff.noprefix`, `diff.mnemonicPrefix`, `diff.srcPrefix`, `diff.dstPrefix`, `diff.submodule`, `diff.ignoreSubmodules`. Все возвращены к значениям git по умолчанию
  (для последней это `untracked`, а не `none`).
  Не меняли разбор: `log.decorate`, `log.date`, `log.follow`, `log.mailmap`, `log.abbrevCommit`, `log.diffMerges`, `format.pretty`,
  `diff.suppressBlankEmpty`, `diff.relative`, `diff.renames`, `diff.wordRegex`, `diff.colorMoved`. `diff.context` оставлен человеку.
  Несуществующий `diff.orderFile` роняет любой `git diff`, не только в worfy; не трогали.

**Остаётся.** Send из поля самой Session и Send из Changes друг друга не запирают: одновременно они могут отправить одни комментарии дважды; так
было и раньше. Popover с текстом виден и поверх Canvas, если уйти из Changes кнопкой ← Canvas: так было и раньше. У Ticket-а, чьей ветки больше
нет, Changes не показывает ни tray, ни popover, текст в store остаётся, но увидеть его негде.

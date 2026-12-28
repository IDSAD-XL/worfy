# 524: Вставка из Windows, ссылки на строку файла и поиск по скрытым значениям в чате

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «chat», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head, пути от `src/renderer/`.

## Что получает человек

Вставленный текст не портится, ссылка агента `src/store.ts:42` открывает файл, ⌘F находит то, что видно на экране.

## Что делаем

1. **[med] CRLF при вставке** (`session/MessageInput.tsx:549-578`, `drafts.ts`, `putAt`): `\r\n` и `\r` становятся `\n` до того, как текст попал в draft, на каждом пути в поле: вставка, drop, snippet, цитата, текст из очереди.
2. **[med] Ссылка `path:строка[:колонка]`** (`markdown/links.ts`, `classifyLink`, `keepWindowsPaths`; `Markdown.tsx:120`): номер строки отрезается от пути и передаётся, если открытие его принимает; `store.ts:42` — ссылка; `C:\x\y.ts:42`
   тоже. Настоящая схема адреса (`javascript:` и прочие) остаётся запрещённой. Отказ открыть виден рядом со ссылкой, как `revealedNote`.
3. **[med] Find и Masking** (`session/transcript-find.ts:68-98`, `Transcript.tsx:775-838`): искать в тексте, который строка показывает. Подсветка совпадает со счётом.
4. **[low]** ⌘Z отменяет вставку (`MessageInput.tsx:559`): вставка через `insertText`, когда поле в фокусе; без окна не проверить, записать как ручной пункт.
5. **[low]** ↑ после перезапуска возвращает прежние сообщения (`SessionView.tsx:266`).
6. **[low]** Команда с пустой первой строкой показывает первую непустую (`src/shared/transcript/find.ts:71`).
7. **Подозрение:** ссылка агента из worktree на новый файл считается от корня Project-а. Если подтвердится, путь считать от папки Session.

## Готово, когда

- [ ] Пункты 1, 2, 3, 5, 6: test, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/message-paste.test.tsx test/unit/markdown.test.tsx test/unit/session-find-masked.test.tsx test/unit/transcript-find.test.ts test/unit/masking-session-views.test.tsx test/unit/session-view.test.tsx test/contract/masking-link.test.ts` exit 0 · mac - · 29d03672ddb35b3dc9d44f6906c368fd7c3510cc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/message-paste.test.tsx test/unit/markdown.test.tsx test/unit/session-find-masked.test.tsx test/unit/transcript-find.test.ts test/unit/masking-session-views.test.tsx test/unit/session-view.test.tsx test/contract/masking-link.test.ts test/contract/masking-store.test.ts test/contract/transcript-parse.test.ts` exit 0 · mac - · 10dc6f1817f79544af3d6d6e26fe5b8f87ff8d92
  - evidence: review pass · PR #3606 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Набор запрещённых схем адреса проверен test-ом после правки пункта 2.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/markdown.test.tsx` exit 0 · mac - · 29d03672ddb35b3dc9d44f6906c368fd7c3510cc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/markdown.test.tsx` exit 0 · mac - · 10dc6f1817f79544af3d6d6e26fe5b8f87ff8d92
  - evidence: review pass · PR #3606 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Ручной пункт (вручную): ⌘Z в окне отменяет вставку.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/`, `src/renderer/markdown/`, `src/shared/transcript/find.ts`

## Итог

- **1. Концы строк.** `\r\n` и `\r` становятся `\n` в одном месте, `drafts.ts` (`keepDraft`, `putAt`, возврат сообщения, чтение сохранённого черновика), а вставка — ещё до Masking.
- **2. Ссылки.** `src/store.ts:42`, `store.ts:42:7`, `C:\x\y.ts:42-50` открывают файл. Место отрезается и никуда не передаётся: открытие отдаёт файл приложению системы, а оно
  номера строки не принимает. Голое имя — ссылка, только если у него есть расширение с буквы, поэтому `javascript:1`, `tel:42` и `localhost:5173` остались запрещёнными. Отказ открыть
  файл или адрес виден рядом со ссылкой.
- **3. Find и Masking.** Счёт идёт в том тексте, который показывает строка; с «As the model saw it» — в placeholder-ах. Незагруженную часть main считает по своей таблице Session: окно
  значений не передаёт, Linked machine их не получает. На 3000 сообщений markdown каждого разбирается один раз за пять запросов.
- **4. ⌘Z.** Вставка до 20 000 символов идёт как набранный текст. Проверить в окне — ручной пункт. Вставка из листа проверки не отменяется.
- **5. ↑.** История берётся из всего загруженного чата. Значение, отправленное через «Send as is», возвращается placeholder-ом: в transcript-е агента оно лежит открытым.
- **6. Команда** называется первой строкой, на которой есть слова.
- **7. Подозрение подтвердилось:** ссылка Session из worktree читалась от корня Project-а. Теперь — от папки Session, а если файла там нет, от корня: worktree мог быть удалён.

Mutant-ы: 33 правила, все красные (`message-paste`, `markdown`, `session-find-masked`, `transcript-find`, `masking-session-views`, `session-view`, `masking-link`). Новые test-ы прошли по
десять раз.

**Rework, круг 1 (review PR #3606).**

- **Summary сжатия** (`isCompactSummary`) теперь `synthetic` уже в `parse.ts`, как в живом чате. Выбран этот путь, а не пропуск в одной `promptHistory`: ни один читатель `kind: 'user'` не
  теряет нужного, а несколько выигрывают. Просмотрены: Sequence (summary больше не открывает ложный turn), Work track (и раньше пропускал), `cutOffTurn` (оборванный turn начинается с
  сообщения человека), название Session (больше не «This session is being continued…»), Find (summary считается в своей свёрнутой строке), поиск по Project-у (summary больше не находит), «Fork from
  here» (и раньше отказывал). Insights этого вида не читает.
- **Записи `bash-input`, `bash-stdout`, `bash-stderr`** остались `kind: 'user'`: команду через `!` ввёл человек, с неё начинается turn. Их пропускает только `promptHistory`.
- **↑/↓** ничего не делают, пока main не отдал таблицу Masking. Окно Linked machine таблицы не получает и ходит по истории сразу: его сообщения main уже закрыл.
- **Значения для Find в main:** `MaskingStore.values` отдаёт одну и ту же Map, пока значения не изменились, для четырёх последних Session; с удалением таблицы Map уходит. На 200 ответах четыре
  запроса разбирают markdown 200 раз, а не 800.
- **`typeInto`:** есть test, где поле показывает другой текст.

Mutant-ы круга: ещё 12 правил, все красные. Два сначала выжили (Map после удаления таблицы, порядок вытеснения), test дописан.

Вне списка «Где в коде»: `src/main/ipc/claude-home.ts`, `src/main/claude-home/transcript-find.ts`, `src/shared/ipc/claude-home.ts`, `src/shared/markdown/visible-text.ts`,
`src/shared/masking/shown.ts`, `src/renderer/polls/Poll.tsx`, `src/main/masking/store.ts` — без них Find не посчитал бы незагруженную часть, а ссылка внутри poll-а не знала бы папки Session.

Не сделано: материалы Epic overview не понимают `notes.md:42` (`src/renderer/epic-overview/spec-text.ts`). Сообщение с комментариями к цитатам показывает placeholder-ы и ищется по ним.

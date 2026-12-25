# 458 — Command palette запускает выбранную команду и говорит об отказе; Esc панели ADR не прерывает агента

Type: task
Status: done 2026-12-25T16:08Z
PR: #3468
Branch: worfy-polish/458
Blocked by: —
Source: глубокий review рамки приложения, 2026-12-25 (пункт 1 нашли обе модели, 2 и 3 — Opus); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Выделение в палитре хранится номером строки (`src/renderer/palette/CommandPalette.tsx:431`, `:438`, `:450`), а список собирается заново при каждом изменении Ticket-ов, Update, PR inbox и очереди gate (`:391-409`). Человек выделил «Ship ticket A/05», строка выше исчезла, Enter без вопроса создал Session для соседнего Ticket-а. Хранится id команды. Команды больше нет — Enter ничего не запускает, пока человек не выделит другую; это видно. Мышь: щелчок по строке, которая только что сдвинулась под указателем, — по той, что нажата (`mousedown`).
2. Панель ADR открыта рядом с чатом, focus в поле ввода, агент работает. Esc закрывает панель и той же клавишей прерывает агента, очередь сообщений задержана (`src/renderer/shell/sidebar/AdrSection.tsx:120-128`, `:147`; `src/renderer/session/MessageInput.tsx:520-522`; `src/renderer/theme/open-layers.ts:61-63`). Первый Esc закрывает только панель, следующий прерывает, как у popup-ов поля (`docs/features/sessions.md:295-297`). Перед тем как дать панели `data-kit-popup`, проверь всех читателей этого атрибута. Поищи другие панели, которые закрываются по Esc и не названы поверхностью.
3. Палитру закрыли, пока команда идёт (`CommandPalette.tsx:462-474`, `:501`, `:604`, `:626-632`): отказ main не виден нигде, и человек считает, что Wave идёт; успех старой команды закрывает уже новую палитру, и остаток набранного уходит агенту; в новой палитре та же команда запускается второй раз. Если палитра закрыта, отказ приходит toast-ом; старая команда не закрывает новую палитру; строка идущей команды показывает, что она идёт; та же команда второй раз не запускается, пока первая не ответила.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления: для 1 `rerender` с новой командой выше выделенной и без выделенной; для 2 работающая Session, focus в поле, Esc дважды; для 3 команда с незавершённым promise, Esc, снова ⌘K, затем отказ и отдельно успех.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/palette-choice.test.tsx test/unit/palette-groups.test.tsx test/unit/composer-popovers.test.tsx test/unit/open-layers.test.tsx` exit 0 · mac - · 1388caa3914359398fe8b5cd634d1d7faad0af46
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/palette-choice.test.tsx test/unit/palette-groups.test.tsx test/unit/composer-popovers.test.tsx test/unit/open-layers.test.tsx` exit 0 · mac - · 5fde8184b6b1b00fa4eb87876cb403605884eb47
- [x] Прежние test-ы палитры, ADR и поля ввода зелёные, mutant-ы красные. `docs/features/app-shell.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/palette test/unit/composer-popovers.test.tsx test/unit/open-layers.test.tsx test/unit/adr-section.test.tsx test/unit/sidebar test/unit/kit- test/unit/focus` exit 0 · mac - · 1388caa3914359398fe8b5cd634d1d7faad0af46
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3456 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/renderer/palette/CommandPalette.tsx`, `src/renderer/shell/sidebar/AdrSection.tsx`, `src/renderer/theme/open-layers.ts`
- `src/renderer/palette/running.ts` (новый), `src/renderer/palette/palette.css`, `src/renderer/palette/commands.ts`
- `test/unit/palette-choice.test.tsx` (новый), `composer-popovers.test.tsx`, `open-layers.test.tsx`, `palette-groups.test.tsx`

## Итог

Все три пункта подтвердились: без исправления новые test-ы красные (11 штук).

1. **Выделение — это команда, а не номер строки.** Строка выше появилась или исчезла — выделение едет вместе с командой. Так же закреплена и первая строка, выделенная при открытии или
   после набора. Команда ушла из списка — не выделено ничего, Enter ничего не запускает, под списком строка «“…” is no longer in the list. Select another command.»; ↑, ↓, указатель или
   набор выделяют снова. Щелчок запускает строку, на которой кнопку нажали, даже если список сдвинулся до отпускания; уведённый с нажатой кнопкой указатель не запускает ничего.
2. **Esc и панель ADR.** Первый Esc в поле закрывает только панель, второй прерывает агента.
3. **Команда живёт дольше палитры.** Отказ после закрытия палитры — toast «<команда>: <причина>». Ответ старой команды не трогает палитру, открытую позже. Строка идущей команды серая,
   с «Running…», и второй раз не запускается, пока main не ответил; другие команды из новой палитры запускаются.

Что стоит знать:

- `data-kit-popup` панель ADR не получила. Его читают двое: поле ввода (`escapeBelongsToPopup`) и `Dialog` kit-а, который по нему отличает popup над окном от страницы под ним; панель ADR лежит
  под окнами, и для `Dialog` это была бы неправда. У неё своя метка `data-window-escape`, её читает только поле ввода.
- Остальные обработчики Esc просмотрены: другой панели, которая закрывается по Esc из поля чата и при этом прерывает агента, нет. Popover и карточка комментария к цитате пропускают Esc
  к полю намеренно (`data-kit-pass-escape`).
- Известный предел: выделение, поставленное само при открытии или после набора, закреплено. Лучшее совпадение, которое пришло в список позже, его не перехватывает. Так решено.
- Ключ идущей команды — Project и id: «New session» двух Project-ов — две команды. «Update worfy», «Restart now» и «Reconnect machine…» от Project-а не зависят и помечены в `commands.ts`
  (`anyProject`): после смены Project второй раз не запускаются.
- Один pull request двух Ticket-ов даёт две строки «Fix checks» с одним id. Чтобы ↑ и ↓ проходили обе, ключ строки — id с номером повтора.
- Подсветка hover в палитре снята: указатель и так выделяет строку, по которой движется, а после сдвига списка hover оставался вторым выделением на чужой строке.
- Щелчок со сдвигом списка проверен и настоящей мышью в chromium: нажата `06`, при отпускании под указателем `05`, запущена `06`.
- 24 mutant-а, все красные. e2e с палитрой прочитаны, менять нечего; локально e2e не запускались.

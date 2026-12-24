# 347 — Browser: browser_read и browser_screenshot говорят, что страница ещё грузится

Type: task
Status: done 2026-12-23T23:45Z
PR: #3350
Branch: worfy-polish/347
Blocked by: 345
Source: review тикета 345 (правдивые ответы `browser_open`), round 2, три замечания уровня low, 2026-12-24

Кто: агент. Глубина review — `low`.

## Что происходит

1. Адрес не ответил за время ожидания, Browser остался, ответ `browser_open` велит посмотреть страницу позже через `browser_read`. Тот отдаёт
   `Page: (no title) — <адрес>` без единой строки дерева и не говорит, что страница ещё грузится (`src/main/browser/cdp.ts`, `read`). Session
   может сообщить человеку, что страница пустая. После медленного `browser_navigate` в заголовке уже новый адрес, а дерево ещё от старой
   страницы. `browser_screenshot` тоже отдаёт картинку без пометки.
2. Test «The site answered meanwhile» (`test/contract/browser-tools.test.ts`) ничего не доказывает: навигация в fake так и не завершилась.
3. Граница «ещё грузится / ошибка» не закреплена test-ами: живут mutant-ы «`StillLoading` на любую ошибку `Page.navigate`», «на любой
   `PageError`» и «`StillLoading` раньше takeover» (`src/main/browser/cdp.ts`, `src/main/mcp/browser-server.ts`).

## Что делаем

- Страница помнит навигацию, которую начал tool и которая не закончилась за время ожидания, пока главный frame не перейдёт на новый документ
  или навигация не кончится ошибкой. Всё это время ответы `browser_read` и `browser_screenshot` говорят, что страница ещё грузится и что
  показанное может быть от прежней страницы. После перехода пометки нет.
- Пометка входит в предел длины ответа `browser_read`.

## Готово, когда

- [x] Test: незаконченная навигация: `browser_read` и `browser_screenshot` говорят «still loading»; после перехода и после ошибки пометки нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts --repeats 9` exit 0 · mac - · 00f612634312baa3a883a94e9d7551cf650f6191
- [x] Test «The site answered meanwhile» завершает навигацию в fake до `browser_read`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts --repeats 9` exit 0 · mac - · 00f612634312baa3a883a94e9d7551cf650f6191
- [x] Test-ы границы: `Page.enable` не ответил — Browser удалён; страница закрыта во время `navigate`; takeover во время загрузки. Три mutant-а выше красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts --repeats 9` exit 0 · mac - · 00f612634312baa3a883a94e9d7551cf650f6191
- [x] `docs/features/browser.md` описывает пометку.
  - evidence: commit pass · worfy-polish/347: browser_read and browser_screenshot say that the page is still loading · - - · 00f612634312baa3a883a94e9d7551cf650f6191
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3348 · - - · cfc0cc9231df639bf965bde3206b1a3d740a242f

## Где в коде

- `src/main/browser/cdp.ts`, `src/main/mcp/browser-server.ts`
- `test/contract/browser-tools.test.ts`

## Итог

Пока навигация, которую начал tool, не закончилась, `browser_read` и `browser_screenshot` начинаются со строки «The page is still loading: what
is shown here may still be the page before it. Look again later.». В `browser_read` строка стоит первой и входит в предел 60 000 знаков.

**Решения.**

- **Когда пометка уходит**: главный frame перешёл на новый документ, `Page.navigate` ответил ошибкой (в том числе после 20 s), навигация
  осталась внутри документа, debugger отключился. После ответа сайта пометку снимает и конец загрузки. До ответа конец загрузки может быть
  от прежней страницы, поэтому он пометку не снимает.
- **Навигация помнится с начала вызова**, а не с 20-й секунды: параллельный `browser_read` тоже говорит правду, и поздний ответ не
  может прийти раньше, чем появится пометка.
- **Клик и ввод** тоже считаются навигацией от tool: медленная ссылка даёт ту же пометку. Загрузка без запроса новой страницы
  (`document.open()` в скрипте) пометки не даёт, иначе она могла бы остаться навсегда.
- **Навигация человека или самой страницы** пометки не даёт, но её документ снимает имеющуюся.
- **Browser заснул**: у проснувшегося новая страница, пометки на ней нет.
- **DevTools отключили debugger, пока клик ждал страницу**: клик больше не ждёт до 20 s, пометки нет.

**Граница.** Если страница пришла, пока шёл ответ `browser_read`, пометка в этом ответе есть: дерево может быть от любой из двух страниц.
Следующий ответ уже без неё.

**Не проверено.** Поведение настоящего Chromium (поздний ответ `Page.navigate` после отмены, порядок событий): test-ы идут на поддельной
странице, Electron не запускался. Windows здесь не проверялась. Русский перевод `browser.md` не менялся.

Проверка: 21 mutant, все красные, среди них три из ticket-а. gate fast не запускался: полный run делает CI.

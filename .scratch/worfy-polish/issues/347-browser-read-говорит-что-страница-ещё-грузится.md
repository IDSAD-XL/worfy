# 347 — Browser: browser_read и browser_screenshot говорят, что страница ещё грузится

Type: task
Status: claimed 2026-12-23T23:00Z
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

- [ ] Test: незаконченная навигация: `browser_read` и `browser_screenshot` говорят «still loading»; после перехода и после ошибки пометки нет.
- [ ] Test «The site answered meanwhile» завершает навигацию в fake до `browser_read`.
- [ ] Test-ы границы: `Page.enable` не ответил — Browser удалён; страница закрыта во время `navigate`; takeover во время загрузки. Три mutant-а выше красные.
- [ ] `docs/features/browser.md` описывает пометку.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/browser/cdp.ts`, `src/main/mcp/browser-server.ts`
- `test/contract/browser-tools.test.ts`

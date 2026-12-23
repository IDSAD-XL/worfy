# 339 — PR, где ждут ответа, стоит в «Ready», если в нём больше 50 review threads

Type: task
Status: claimed 2026-12-23T16:21Z
Branch: worfy-polish/338
Blocked by: —
Source: поиск дефектов 2026-12-23 на 68c2c060f; воспроизведено красным test-ом

Кто: агент. Глубина review — `low`.

## Что происходит

PR одобрен и зелёный, 50 threads закрыты (например, от бота), в 51-м reviewer ждёт ответа. `src/main/github/inbox.ts` читает
`reviewThreads(first: 50)` без `totalCount` и `pageInfo`. PR inbox показывает «Ready» и 0 открытых threads, утренний digest — «1 ready to
merge». Обрезка нигде не названа.

Два мелких случая рядом:
- `src/main/mcp/browser-server.ts`: вход в Browser profile истёк, profile удалён, а красная строка Health check с его именем висит до
  перезапуска worfy (`expiredOn` чистит только успешный вход того же profile).
- `src/main/github/pr-search.ts`: ответ поиска «search again» после ошибки хранится 60 секунд, и повтор отдаёт тот же неудачный ответ.

## Что делаем

- Прочитать, сколько threads всего. Прочитаны не все — дочитать остальные страницы только для такого PR; предел на число страниц. Предел
  достигнут — PR не в «Ready», и строка говорит почему. Расход GraphQL для обычных PR не растёт.
- Проверить соседние запросы с `first:` (reviews, checks, comments): обрезка, которая меняет группу PR, лечится так же.
- Удаление Browser profile убирает его из `expiredOn` и пересчитывает строку.
- Неудачный или неполный ответ поиска в памяти не хранится.

## Готово, когда

- [ ] Test-ы: 51 thread, последний открыт; предел страниц; 49 threads — один запрос, как раньше.
- [ ] Test-ы удаления profile (весь путь IPC) и повтора поиска после ошибки.
- [ ] `docs/features/pr-inbox.md` обновлена, если правило для человека изменилось. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/github/inbox.ts` — `pullFields`
- `src/main/mcp/browser-server.ts`, `src/main/ipc/browser.ts`
- `src/main/github/pr-search.ts`

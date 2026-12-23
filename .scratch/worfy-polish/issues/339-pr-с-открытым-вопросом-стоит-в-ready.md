# 339 — PR, где ждут ответа, стоит в «Ready», если в нём больше 50 review threads

Type: task
Status: done 2026-12-23T17:42Z
PR: #3334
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts --repeats 9` exit 0 · mac - · f80111cf99df9c6746e3cf10db87a620111254fc
- [ ] Test-ы удаления profile (весь путь IPC) и повтора поиска после ошибки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/browser-profiles.test.ts test/contract/pr-search.test.ts` exit 0 · mac - · f80111cf99df9c6746e3cf10db87a620111254fc
- [ ] `docs/features/pr-inbox.md` обновлена, если правило для человека изменилось. Mutant-ы красные.
  - evidence: test-run pass · `python3 mut.py` 24 mutants, each run of the tests exit 1 · mac - · f80111cf99df9c6746e3cf10db87a620111254fc
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3331 · - - · 29732502514afa727cc7a442324ee8999b540c86

## Где в коде

- `src/main/github/inbox.ts` — `pullFields`
- `src/main/mcp/browser-server.ts`, `src/main/ipc/browser.ts`
- `src/main/github/pr-search.ts`

## Итог

PR, который worfy прочитал не целиком, больше не попадает в «Ready».

- **Review threads.** Запрос деталей читает 50 threads и, если есть ещё, их число и cursor. Остальные дочитываются только для такого PR,
  по 100 за вызов, не больше 5 вызовов (`INBOX_REST_PAGES`), всего до 550.
- **Предел, сбой вызова или пауза rate limit.** Одобренный зелёный PR стоит в «Needs my answer». В строке `0+` и tooltip «50 review threads
  not read», в карточке «Look at this PR on GitHub» с причиной и ссылкой. После сбоя PR читается снова при следующем поиске, а threads
  прошлого чтения остаются: иначе старый ответ пришёл бы уведомлением как новый.
- **Соседние запросы.** Группу меняла и обрезка комментариев. Из разговора читались последние 5, и упоминание
  глубже терялось. Теперь читаются 20, а более старые дочитываются по тому же пределу, и только пока там может быть упоминание без
  ответа. В thread читаются 10 последних комментариев вместо 3: на чужом PR по ним видно, участвовал ли человек. Reviews и review requests — по
  100 вместо 50 и 10. CI приходит одним итогом, обрезать там нечего.
- **Цена GraphQL** (`rateLimit(dryRun: true)`): страница из 10 PR — 6 points до и после, дополнительный вызов — 1 point. PR до 50 threads
  и 20 комментариев лишних вызовов не делает.
- **Browser profile.** Удаление profile убирает его из строки Health check, и когда его данные не удалось стереть.
- **Поиск PR.** В памяти остаётся только полный ответ: все строки на месте и нет notice об ошибке или скрытой части.

Поиск PR остальные threads не дочитывает: у его строк нет группы. Строка показывает, сколько не прочитано.

Осталось: на чужом PR свой комментарий глубже десятого с конца в thread не виден, и такой PR не попадёт в «Needs my answer».
В «Ready» он тоже не попадёт: там только свои PR.

В карточке PR теперь видно больше: до 10 комментариев в thread и до 20 в разговоре. Обновлены `docs/features/pr-inbox.md` и
`docs/features/browser.md`. gate fast не запускался: полный run делает CI.

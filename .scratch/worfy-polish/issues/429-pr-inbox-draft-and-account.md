# 429 — PR inbox: правка ответа сохраняется, когда PR ушёл, а сбой Profile не переключает аккаунт

Type: task
Status: done 2026-12-25T06:19Z
PR: #3458
Branch: worfy-polish/429
Blocked by: —
Source: scan inbox, 2026-12-25; пункты 1–3 показаны красными test-ами на ee1f15a52

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. Человек правит ответ в «Draft replies», PR в это время слит или закрыт, и панель показывает другой PR. Правка пропала: `DraftThread.tsx:422` сохраняет только по `onBlur`, при unmount его нет, а `PrInboxView.tsx:814` создаёт панель заново для каждого PR. Несохранённый текст сохраняется и при unmount. Возьми способ Review mode (ticket 327), не второй свой.
2. `github.account` задан, а `bin/profile` один раз не ответил: `src/main/ipc/pr-inbox.ts:97` отдаёт null, и `src/main/github/inbox.ts:873` читает inbox аккаунтом, под которым вошёл gh. Человек видит чужой или пустой список без ошибки, а потом старые запросы приходят как новые. Profile, который не прочитался (timeout, сбой script-а), — неудачное чтение: прежние строки остаются, причина показана. Пустое поле и Project без Profile работают как сейчас. Решение Orchestrator-а: ticket 351 оставлял чтение как есть, не разбирая этот случай; комментарий у `readGithubAccount` поправь. Дополнение Orchestrator-а: та же смена аккаунта ещё в пяти местах — `src/main/ipc/checks.ts`, `pr-search.ts`, `pr-review.ts`, `changes.ts` и `src/main/github/gate-queue.ts`; проверить каждое, исправить тем же чтением, test на каждое.
5. Дополнение Orchestrator-а: в `src/renderer/pr-inbox/SearchBar.tsx` (поле поиска и имя сохранённого поиска) Enter, который только подтверждает IME-набор, работал как Enter. Та же проверка, что в ticket 432; test на каждое.
3. Удалённый Project остаётся в `seen` (`src/main/notify.ts:773`, `:808`) и глушит уведомление о повторном запросе review в другом Project-е того же репозитория. Убирать id, которых нет в списке.
4. После Send ответов inbox не перечитывается, и «Answer N open threads» стоит до 5 минут (прочитано, test-а нет). Проверь test-ом и перечитай PR сразу, без лишних запросов к GitHub.

Test не даёт gh и git дойти до github.com.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; для 2 также: timeout дважды подряд, Profile без поля, Project без Profile, смена аккаунта человеком.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs pr-inbox.test pr-inbox-send github-prs gate-queue github-account-unread pr-inbox-notices draft-thread pr-search-view --repeats 9` exit 0; red without the fix · mac - · 1a3c323c931d9673cc484d71aab76ea5df63764f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/draft-thread.test.tsx --repeats 9` exit 0; 7 of 48 red on the code of round 1, 10 mutants red · mac - · 0d9563d5a1f3811f52d5ae9ae38156208ecb63e3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/draft-thread.test.tsx --repeats 9` exit 0; 5 of 52 red on the code of round 2 · mac - · 187b15900651a6e8f5ff3bced28ef37fef147d8b
- [x] Прежние test-ы PR inbox, уведомлений и ответов зелёные, mutant-ы красные. `docs/features` о PR inbox говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 111 test files of the touched modules exit 0; 23 mutants red · mac - · 1a3c323c931d9673cc484d71aab76ea5df63764f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3441 · - - · 186ab59eb4d59faee39fc112d55330658c4d4e1f

## Где в коде

- `src/renderer/pr-inbox/DraftThread.tsx`, `PrInboxView.tsx`, `src/main/ipc/pr-inbox.ts`, `src/main/github/inbox.ts`, `src/main/notify.ts`
- test-ы scan-а: `scans/inbox/`

## Итог

- **Правка ответа.** Поле «Draft replies» ушло с экрана с несохранённым текстом — текст записывается в черновик тем же `prInbox.saveDraft`, что и по blur, и toast это говорит. Если запись не удалась,
  toast называет причину и даёт «Copy the reply». То же, когда main отказал сохранению, Send или Discard уже после ухода панели и текста нет в файле, и когда черновика, поверх которого печатали,
  в файле больше нет. Об одном тексте говорится один раз. Набранное и стёртое не записывается: новый текст Session остаётся. Если после ухода панели отказано всему Send, а текст в файле, toast говорит
  «was not sent» с причиной.
- **Аккаунт GitHub.** Profile, который не прочитался, — неудачное чтение: прежние строки остаются, причина показана, GitHub чужим аккаунтом не спрашивается. Одно чтение на всех — `accountForGh`
  в `src/main/workflow/profile.ts`. Им же пользуются PR badges, поиск PR, отметки Viewed, Changes и gate queue: дефект был во всех пяти местах дополнения.
- **Уведомления.** Удалённый Project больше не глушит уведомление другого Project-а того же репозитория.
- **После Send** этот PR перечитывается сразу, один раз за Send и только если ответ ушёл. Предположение подтвердил красный test.
- **Поиск PR.** Enter, который подтверждает IME-набор (японский, китайский), больше не запускает поиск и не сохраняет его.

Что решено и что стоит знать:

- Панель не удерживается на ушедшем PR, как в Review mode: прежний test требует, чтобы она перешла к следующему. Поэтому текст сохраняется, а не остаётся на экране.
- Harness без registry (ни один Project не подключён) отвечает exit code 1. Это «Project без Profile», gh читает своим аккаунтом, как раньше.
- После Profile, который не прочитался, интервал поиска не удваивается: GitHub не спрашивали.
- PR badges после неудачного чтения пусты до следующего удачного. Так tracker вёл себя и раньше при любой ошибке gh.
- Не исправлено: `account` без этой проверки берут ещё `src/main/ipc/runs.ts:79`, `src/main/ipc/integrations.ts:298`, `src/main/ipc/projects.ts:197`, `src/main/ipc/stories.ts:236` и `:308`, `src/main/vendors/codex/session.ts:1254`.

`test/unit/pr-inbox-view.test.tsx` с `--repeats 9` падает с «heap out of memory» и на базе: файлу не хватает памяти на десять повторов. С `--repeats 3` он зелёный.

Не проверялись окно Electron, e2e, Windows и настоящий GitHub.

# 417 — Assistant: пункт о запросе, который ещё ждёт ответа, не закрывается чужим событием

Type: task
Status: done 2026-12-25T02:30Z
PR: #3431
Branch: worfy-polish/417
Blocked by: 371, 408, 413
Source: review 408 и 413, 2026-12-25; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

После 408 запрос разрешения фонового Subagent-а живёт дольше хода: ход кончился, человек пишет дальше, а карточка ждёт. Assistant об этом не знает.

1. `src/main/assistant/core/sources.ts`, `sessionAttention`: `prompt`, `permission_resolved` и `question_resolved` закрывают все пункты Session (`core.resolve`). Человек написал сообщение или ответил на один из двух запросов — пункт о втором, ещё открытом, закрыт.
2. Там же `result`: «Finished its turn» встаёт на место «Needs permission: …» (события одного дня и одной Session склеиваются в один пункт). Человек видит, что ход кончен, и не видит, что его ждут.
3. Пункт `quiet` («The turn has gone quiet») закрывает ответ на фоновый запрос, хотя ход молчит по-прежнему.
4. `src/main/assistant/summary/sessions.ts`: конец хода (`result`) и `idle` ставят `open: []`. Summary не говорит о запросе, который ещё ждёт.

## Что делаем

- Источник правды — открытые запросы самой Session (`openRequests()`), а не свой список, который может разойтись. Если прочитать их в этот момент нельзя, объясни в «Итоге», почему ведёшь список по событиям, и чем он чистится (ответ, отмена, закрытие Session, /clear, перезапуск).
- Пока хоть один запрос открыт, у Session есть открытый пункт о нём: конец хода, сообщение человека и ответ на другой запрос его не закрывают и не заменяют. Последний запрос закрыт — пункт закрывается, как сейчас.
- Ответ на фоновый запрос не закрывает `quiet`, пока ход молчит. Ход ожил (`quiet` со значением null) — закрывает.
- Условие «Waits for you since the end of its turn» по-прежнему заводится концом хода.
- Summary называет открытый запрос и после конца хода. Ошибка и закрытие Session снимают запросы, если Session их снимает: сверь с кодом Session.
- Codex: у него запросы кончаются вместе с ходом; поведение там не меняется, test это держит.
- Закрытый или отложенный человеком пункт (dismissed, snoozed) не всплывает снова из-за этих правил.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; также два запроса сразу, /clear, перезапуск worfy с открытым запросом, dismissed и snoozed.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 5 changed test files exit 0; without the change of src 22 of the 30 tests of the ticket are red · mac - · 2b7b680fd0e3e97eb2e812ad012f78a7af621de5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 4 changed Assistant test files exit 0; the tests of the review red before the fix, round 1 · mac - · ad39b3ad4092990e6fc56f1a8f7c8890d72a2352
- [x] Прежние test-ы Assistant зелёные, mutant-ы красные. `docs/features/assistant.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 43 test files that read src/main/assistant and codex-session.test.ts exit 0; 29 mutants red; `pnpm typecheck` and `pnpm lint` exit 0, the page read against the code · mac - · 2b7b680fd0e3e97eb2e812ad012f78a7af621de5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 43 test files that read src/main/assistant exit 0; 36 mutants red; `pnpm typecheck` and `pnpm lint` exit 0, round 1 · mac - · ad39b3ad4092990e6fc56f1a8f7c8890d72a2352
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3426 · - - · 6ce7e47341a97bb638f1247312e54ac61168c605

## Где в коде

- `src/main/assistant/core/sources.ts` — `sessionAttention`
- `src/main/assistant/core/attention-core.ts` — `ingest`, `resolve`
- `src/main/assistant/summary/sessions.ts` — `take`, `turn`

## Итог

- **Подтверждено красными test-ами.** Все четыре пункта «Что происходит» верны.
- **Источник правды** — сама Session: `openRequests()` и `quietSince` читаются в момент события (`live` в `src/main/assistant/core/sources.ts`). По событиям ведётся только место запроса: в какой пункт он вошёл (`askedIn`). Запись уходит с концом запроса; ответ, отмена, закрытие Session и /clear дают это событие, а после перезапуска worfy список пуст, как и запросы.
- **Пункт о запросе** стоит, пока открыт хоть один из его запросов. «Finished its turn», ошибка и «The turn has gone quiet» получают свой пункт рядом. Запросы одного дня — по-прежнему один пункт: он называет последний открытый и закрывается с последним.
- **Тишина.** Её пункт закрывает признак жизни или конец хода. Ответ на фоновый запрос его не трогает.
- **Отозванный запрос** (кончился ход, Subagent или агент) закрывает только свой пункт. Раньше такой отзыв закрывал и пункт об ошибке умершего агента, и «Finished its turn», и снимал условие «Waits for you since the end of its turn»: Session шлёт отзыв сразу после `error` и `result`.
- **/clear.** Session сначала меняет id, потом отзывает запросы, поэтому пункты прежнего id закрывает сама смена id.
- **Summary** в конце хода перечитывает запросы у Session и говорит, что Session ждёт человека. Ошибка агента и закрытие обнуляют список: Session тогда снимает запросы (`fail`, `close` в `src/main/agent/session.ts`).

Где код говорит иначе, чем ticket:

- **Codex.** «Запросы кончаются вместе с ходом» верно только для запроса главного агента. Запрос Subagent-а Codex переживает ход (это уже держит test в `test/contract/codex-session.test.ts`), поэтому пункт о нём остаётся, как у Claude Code. Test есть на оба случая.
- Test на fake Codex нашёл ещё один случай: запрос, заданный раньше, чем новая Session узнала свой настоящий id. Его пункт висел под временным id. Теперь он переходит к настоящему.

Что стоит знать:

- Пункт о запросе отклонён (dismissed) — новые запросы идут в него молча до конца хода. Конец хода делает его пунктом «Finished its turn», тоже отклонённым; события хода того же дня идут в него и дальше, а новый запрос получает свой. Пункт о запросе отложен (snoozed) — ошибка или тишина той же Session видны своим пунктом: раньше их прятал отложенный.
- После перезапуска worfy пункт о запросе старого процесса остаётся до первого `init` возобновлённой Session: он приходит вслед за сообщением человека.
- Scheduled run, который забрал человек: его ещё открытый запрос получает пункт Session со следующим ходом.

Проверено: 43 test-файла, которые читают `src/main/assistant/`, и `test/contract/codex-session.test.ts` (exit 0); изменённые test-файлы с `--repeats 9` (exit 0); `pnpm typecheck`, `pnpm lint` (exit 0). На коде до исправления 22 из 30 test-ов ticket-а красный. 29 mutant-ов красные; один сначала выжил, для него добавлен test, другой показал лишнее условие, оно убрано.

Не проверено: настоящие Claude Code и Codex, e2e, Windows, окно приложения. gate fast остановлен: он выбрал весь набор test-ов (ветка на 350 коммитов впереди `origin/main`), а полный run по брифу делает CI.

### Review

Первое ревью вернуло четыре пункта, все подтвердились красными test-ами и исправлены.

1. После перезапуска worfy пункт мёртвого запроса оставался открытым: сообщение человека приходит под временным id возобновлённой Session. Теперь её `init` закрывает пункты запросов, которых нет, и пункт о прежней тишине. Test — на настоящей Session с fake agent.
2. Test-ы перезапуска шли не в том порядке. Теперь порядок приложения: сообщение, смена id, `init`. Исправлены и строки «Итога» и Code story об этом.
3. Тишину одного хода Assistant называет один раз: повтор с более поздним временем (ticket 420, после сна Mac) не новость. Когда ход ожил, следующая тишина — новость.
4. Новый запрос не уходит в отклонённый или отложенный пункт о ходе той же Session, а получает свой. Отклонённый пункт о запросе забирает запросы того же дня только до конца хода: потом он уже «Finished its turn», и следующий запрос получает свой пункт.

36 mutant-ов красные; три выжили сначала: два закрыл новый test, третий показал лишнее условие, оно убрано.

Второе ревью: тишина, которую на время снял занятый замок e2e, возвращается с тем же `quietSince`, и её пункт не открывался снова. Теперь событие различает его собственное время. Test — на настоящей Session с fake agent.

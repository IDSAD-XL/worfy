# 378 — Черновики review и комментарии к diff переживают сбой записи

Type: task
Status: done 2026-12-24T06:17Z
PR: #3375
Branch: worfy-polish/378
Blocked by: 372
Source: находки review тикетов 348, 356, 359 и просмотра кода 2026-12-23, собраны Orchestrator-ом

Кто: агент. Глубина review — `medium`.

## Что происходит

Пять мелких сбоев в одном месте: черновики review в `src/main/github/` и комментарии к строкам в `src/renderer/session/quote-store.ts`.

1. Если отметка конца Agent review один раз не записалась, готовый review показан как «пишется» до нажатия Stop (`src/main/github/pr-review-agent.ts`, `ending`).
2. Ошибка чтения битого черновика кладёт в log до 10 символов его текста (`src/main/github/pr-review-draft.ts`, `JSON.parse`).
3. Пять отказов файловой системы подряд — это 20–50 ms; короткая блокировка папки (антивирус, индексатор) даёт человеку ошибку записи (`pr-review-draft.ts` и `harness/bin/pr-review-draft`, `REFUSED_TRIES`).
4. Отклонённая запись комментария не повторяется, пока сам комментарий не изменят (`quote-store.ts`).
5. Сообщение с комментариями стоит в очереди за `/clear`; если его убрать из очереди после смены Session, комментарии не возвращаются на место (`quote-store.ts`).

## Что делаем

- Каждый пункт сначала воспроизведён test-ом; если не воспроизводится, это записано в Итоге, а код не меняется.
- 1: ошибка записи отметки повторяется, как остальные записи черновика; review не остаётся «пишется».
- 2: в log идёт причина без текста черновика.
- 3: отказы считаются по времени, около секунды, одинаково в main и в script-е.
- 4: отклонённая запись повторяется вместе со следующей и при следующем открытии.
- 5: комментарии возвращаются в tray той Session, в которой человек теперь пишет.

## Готово, когда

- [x] Test на каждый из пяти пунктов, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/pr-review-agent.test.ts test/contract/pr-review-draft.test.ts test/contract/harness-pr-review-draft.test.ts test/unit/quote-store.test.tsx` exit 0 · mac - · cb18230465f7bfe5e9be9088459264260ee1ff07
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/pr-review-agent.test.ts test/contract/pr-review-draft.test.ts test/contract/harness-pr-review-draft.test.ts` exit 0 · mac - · 780f984d369ea05d43ca1a4833aea25af9ca9b75
- [x] Прежние test-ы черновиков и комментариев зелёные; правка человека не теряется.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 21 test files of the direct users, 1323 tests, exit 0 · mac - · cb18230465f7bfe5e9be9088459264260ee1ff07
- [x] Mutant-ы красные. Документы, где поведение описано, говорят то же.
  - evidence: test-run pass · 23 mutants red; `node scripts/check-feature-docs.mjs` exit 0 · mac - · cb18230465f7bfe5e9be9088459264260ee1ff07
  - evidence: test-run pass · 9 more mutants red after the review; `node scripts/check-feature-docs.mjs` exit 0 · mac - · 780f984d369ea05d43ca1a4833aea25af9ca9b75
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3373 · - - · 5bde8a747d3a97ede0e461dd31f6a3ecabce7f49

## Где в коде

- `src/main/github/pr-review-agent.ts`, `src/main/github/pr-review-draft.ts`
- `harness/bin/pr-review-draft`
- `src/renderer/session/quote-store.ts`

## Итог

**1. Отметка конца Agent review — исправлено.** Ошибка чтения черновика во время отметки оставляла watch жить без единой новой проверки,
и готовый review стоял «пишется» до Stop. Теперь следующая проверка, через полсекунды, пробует снова, в log идёт одна строка. Рядом нашлась вторая
дорога к тому же: если в момент конца не читался сам черновик, watch кончался сразу и без отметки. Теперь у него 10 проверок подряд, около 5
секунд; потом watch кончается, а Review mode перечитывает черновик и показывает причину или «Agent stopped». Отказ диска при самой записи и раньше
повторялся сам (ticket 354).

**2. Текст черновика в log — исправлено.** Причина теперь `is not JSON (26 characters)`: размер вместо слов parser-а. Так же и при
просмотре старых черновиков (`prune`), где была та же утечка.

**3. Отказы lock-а — исправлено.** Main и script считают отказы по времени, `REFUSED_MS` = 1 s, а не пять попыток. Test сверяет все три числа обоих
писателей. Цена: в папке, куда писать нельзя совсем, каждая попытка записи длится секунду. При выходе секунда одна на все ждущие черновики.

**4. Отклонённая запись комментария — воспроизвелась половина.** Повтор вместе со следующей записью любой Session уже сделан в ticket 368, test на него
есть и краснеет без той правки. Повтора при открытии Session не было: без новой правки запись ждала закрытия окна, а crash его не ждёт. Добавлен.

**5. Комментарии сообщения за `/clear` — не воспроизводится, код не тронут.** Исправлено в ticket 368: раунд идёт за очередью под новый id, и
удаление сообщения возвращает комментарии в tray новой Session. Test-ы `session-comment-paths.test.tsx` и `quote-store.test.tsx` краснеют, если эту
правку убрать.

**После review.** Конец run-а по расписанию тоже пробует отметку черновика до 10 раз, если тот не читается: раньше Schedule показывал done, а Review
mode потом «Agent stopped». Добавлены test-ы: чужой lock начинает счёт отказов заново в обоих писателях; неудачные проверки, пока Session пишет, в
счёт не идут; удачное чтение счёт сбрасывает.

**Осталось.** Script в своём отказе по-прежнему повторяет слова parser-а: это ответ агенту в его Session, не log. Windows, Electron и e2e не запускались.
